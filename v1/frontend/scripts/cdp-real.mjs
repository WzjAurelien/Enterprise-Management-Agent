/**
 * 真实后端联调校验：强制 real 通道后提交问题，验证界面渲染的是真实数据库证据。
 * 判据：证据编号为 EVD-（真实，写入 MySQL），而不是演示数据用的 EV-DEMO-。
 *
 * 用法：node scripts/cdp-real.mjs <cdpBase> <outDir>
 */
import { writeFileSync } from "node:fs";

const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const outDir = process.argv[3] ?? ".";

const target = await (
  await fetch(`${cdpBase}/json/new?http://127.0.0.1:5173/%23/assistant`, { method: "PUT" })
).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  }
});
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`timeout: ${method}`));
      }
    }, 90_000);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1680,
  height: 1050,
  deviceScaleFactor: 1,
  mobile: false,
});

// 强制真实后端通道（localStorage 中的手动选择）
await evaluate(`localStorage.setItem('maixu.channel.manual', 'real')`);
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/assistant" });
await sleep(4000);

const channel = await evaluate(`document.body.innerText.includes('真实后端')`);
console.log(`channel badge shows 真实后端: ${channel}`);

const submitted = await evaluate(`(() => {
  const textarea = document.querySelector('textarea');
  if (!textarea) return 'no-textarea';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(textarea, '订单 SO-20260916-001 的履约风险与客户信用敞口如何？请给出处置建议。');
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === '提交任务');
  if (!btn) return 'no-button';
  btn.click();
  return 'submitted';
})()`);
console.log(`submit: ${submitted}`);

const waitFor = async (expression, timeoutMs) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await evaluate(expression);
    if (value) return { ok: true, elapsed: Date.now() - started };
    await sleep(1000);
  }
  return { ok: false, elapsed: Date.now() - started };
};

const running = await waitFor(`document.body.innerText.includes('调查中')`, 30_000);
console.log(`running state visible: ${running.ok} (${running.elapsed}ms)`);

// 真实模型下，mission_status 会在结果写入前就进入 ACTION_PENDING，
// 因此终态判定必须同时要求结果已渲染（证据覆盖率卡片出现）。
const settled = await waitFor(
  `document.body.innerText.includes('证据覆盖率') && /(待审批|已交付|部分完成|已失败)/.test(document.body.innerText)`,
  300_000,
);
console.log(`terminal state: ${settled.ok} (${settled.elapsed}ms)`);

const state = await evaluate(`(() => {
  const t = document.body.innerText;
  const e = Array.from(document.querySelectorAll('button')).map((b) => b.textContent.trim());
  return {
    missionNo: (t.match(/MSN-\\d{8}-[0-9A-F]+/g) || []).slice(-1)[0] || null,
    realEvidence: (t.match(/EVD-[0-9A-F]+/g) || []).length,
    demoEvidence: (t.match(/EV-DEMO-\\d+/g) || []).length,
    coverage: t.includes('证据覆盖率'),
    providerLine: (t.match(/Provider [a-z-]+/) || [])[0] || null,
    planChip: /Plan v\\d/.test(t),
    hasPlanStep: t.includes('调查计划'),
    hasPolicyRow: t.includes('风险审查') || t.includes('风险门控'),
    candidatesTab: e.includes('候选方案'),
  };
})()`);
console.log(`state: ${JSON.stringify(state)}`);

// 时间线
await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '审计时间线');
  if (b) b.click();
  return true;
})()`);
await sleep(2000);
const timeline = await evaluate(`(() => {
  const t = document.body.innerText;
  return {
    missionCreated: t.includes('创建经营任务'),
    planCreated: t.includes('生成调查计划'),
    tool: t.includes('调用工具'),
    agentRun: t.includes('Agent 调查'),
    artifact: t.includes('候选解决方案与风险评估'),
  };
})()`);
console.log(`timeline: ${JSON.stringify(timeline)}`);

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/real-backend.png`, Buffer.from(shot.data, "base64"));
console.log(`screenshot: ${outDir}/real-backend.png`);

// 切回自动通道，避免影响后续演示
await evaluate(`localStorage.removeItem('maixu.channel.manual')`);
ws.close();
process.exit(0);
