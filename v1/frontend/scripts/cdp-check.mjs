/**
 * 用 CDP 驱动真实 Chromium（Edge）验证异步问答闭环：
 * 打开 /#/assistant → 在输入框提交问题 → 等待轮询进入终态
 * → 断言结果面板 / 方案 / 风险 / 证据抽屉 / 时间线。
 *
 * 用法：node scripts/cdp-check.mjs <cdpBase> <outDir>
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) {
    throw new Error(`eval failed: ${JSON.stringify(result.exceptionDetails)}`);
  }
  return result.result.value;
}

const log = [];
const record = (message) => {
  log.push(message);
  console.log(message);
};

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1680,
  height: 1050,
  deviceScaleFactor: 1,
  mobile: false,
});

await sleep(3500);
record(`title=${await evaluate("document.title")}`);

// 通过真实输入框提交，走完整 ask-async → 轮询链路
const submitted = await evaluate(`(() => {
  const textarea = document.querySelector('textarea');
  if (!textarea) return 'no-textarea';
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    'value',
  ).set;
  setter.call(textarea, '星港咖啡的急单能不能按期交付？缺口和信用风险分别有多大？');
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  return 'typed';
})()`);
record(`composer input: ${submitted}`);

const clicked = await evaluate(`(() => {
  const buttons = Array.from(document.querySelectorAll('button'));
  const target = buttons.find((b) => b.textContent.trim() === '提交任务');
  if (!target) return 'no-button';
  target.click();
  return 'submitted';
})()`);
record(`composer submit: ${clicked}`);

const waitFor = async (expression, timeoutMs, label) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await evaluate(expression);
    if (value) return { ok: true, value, elapsed: Date.now() - started };
    await sleep(1000);
  }
  return { ok: false, value: null, elapsed: Date.now() - started, label };
};

const running = await waitFor(
  `(() => { const t = document.body.innerText; return t.includes('调查中') || t.includes('规划中'); })()`,
  20_000,
  "running-state",
);
record(`running state visible: ${running.ok} (${running.elapsed}ms)`);

const settled = await waitFor(
  `(() => { const t = document.body.innerText; return t.includes('证据覆盖率') && /(待审批|已交付|部分完成|已失败)/.test(t); })()`,
  90_000,
  "terminal-state",
);
record(`terminal state reached: ${settled.ok} (${settled.elapsed}ms)`);

const summary = await evaluate(`(() => {
  const text = document.body.innerText;
  const missionNo = (text.match(/MSN-\\d{8}-\\d{4}/g) || []).slice(-1)[0] || null;
  return {
    missionNo,
    coverage: text.includes('证据覆盖率'),
    plan: /Plan v\\d/.test(text),
    pendingHint: text.includes('等待人工审批'),
    tokenLine: (text.match(/Token [\\d,]+/) || [])[0] || null,
    modelCalls: (text.match(/模型调用 [\\d,]+ 次/) || [])[0] || null,
  };
})()`);
record(`result summary: ${JSON.stringify(summary)}`);

// 方案 / 风险面板
await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '候选方案');
  if (b) b.click();
  return true;
})()`);
await sleep(1200);
const solutions = await evaluate(`(() => {
  const t = document.body.innerText;
  return {
    hasRecommended: t.includes('推荐方案理由'),
    hasTransfer: t.includes('临期库存优先'),
    hasL3: t.includes('追加生产补足缺口'),
  };
})()`);
record(`solutions panel: ${JSON.stringify(solutions)}`);

await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '风险门控');
  if (b) b.click();
  return true;
})()`);
await sleep(1200);
const risk = await evaluate(`(() => {
  const t = document.body.innerText;
  return {
    hasFormula: t.includes('R = w1'),
    hasLevel: /L[0-3]/.test(t),
    hasRule: t.includes('CROSS_WAREHOUSE_TRANSFER') || t.includes('CREDIT_RELEASE_REQUIRES_APPROVAL'),
  };
})()`);
record(`risk panel: ${JSON.stringify(risk)}`);

// 证据抽屉（从证据发现面板点击具体证据编号进入）
await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '证据发现');
  if (b) b.click();
  return true;
})()`);
await sleep(1400);
const chipClicked = await evaluate(`(() => {
  const chip = Array.from(document.querySelectorAll('button')).find((x) => /^EV-DEMO-\\d+$/.test(x.textContent.trim()));
  if (!chip) return 'no-chip';
  chip.click();
  return chip.textContent.trim();
})()`);
record(`evidence chip clicked: ${chipClicked}`);
await sleep(2500);
const evidence = await evaluate(`(() => {
  const t = document.body.innerText;
  return {
    drawerTitle: t.includes('证据明细'),
    hash: t.includes('SHA-256 Content Hash'),
    payload: t.includes('Evidence Payload'),
    confidence: t.includes('置信度'),
    evidenceNo: (t.match(/EV-DEMO-\\d+/g) || []).slice(-1)[0] || null,
    sourceSystem: (t.match(/maixu_food\\.[a-z_]+/g) || [])[0] || null,
  };
})()`);
record(`evidence drawer: ${JSON.stringify(evidence)}`);

await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('关闭 (Esc)'));
  if (b) b.click();
  return true;
})()`);
await sleep(900);

// 时间线
await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '审计时间线');
  if (b) b.click();
  return true;
})()`);
await sleep(1800);
const timeline = await evaluate(`(() => {
  const t = document.body.innerText;
  return {
    planV1: t.includes('生成调查计划 v1'),
    planV2: t.includes('生成调查计划 v2'),
    tool: t.includes('调用工具'),
    policy: t.includes('风险审查'),
    artifact: t.includes('候选解决方案与风险评估'),
    changeReason: t.includes('变更原因'),
  };
})()`);
record(`timeline: ${JSON.stringify(timeline)}`);

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/assistant-settled.png`, Buffer.from(shot.data, "base64"));
record(`screenshot written: ${outDir}/assistant-settled.png`);

ws.close();
process.exit(0);
