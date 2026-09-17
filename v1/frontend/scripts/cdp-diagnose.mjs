/**
 * 诊断：打开助手页，遍历会话列表里每一条，打印右侧过程面板的实际文本。
 * 用于判断"没有返回结构化结果"到底是哪个任务、什么原因。
 *
 * 用法：node scripts/cdp-diagnose.mjs <cdpBase> <outDir>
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
        reject(new Error(`timeout ${method}`));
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

// 真实后端通道 + 干净状态
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/assistant" });
await sleep(5000);

const sessionCount = await evaluate(`(() => {
  const buttons = Array.from(document.querySelectorAll('button'));
  return buttons.filter((b) => /\\d+ 轮/.test(b.textContent)).length;
})()`);
console.log(`会话条数: ${sessionCount}`);

for (let index = 0; index < sessionCount; index += 1) {
  const clicked = await evaluate(`(() => {
    const buttons = Array.from(document.querySelectorAll('button')).filter((b) => /\\d+ 轮/.test(b.textContent));
    const target = buttons[${index}];
    if (!target) return null;
    target.click();
    return target.textContent.trim().slice(0, 34);
  })()`);
  if (!clicked) continue;
  await sleep(4000);

  const panel = await evaluate(`(() => {
    const text = document.body.innerText;
    const missionNo = (text.match(/MSN-\\d{8}-[0-9A-F]+/g) || []).slice(-1)[0] || null;
    return {
      missionNo,
      hasNoResultMessage: text.includes('没有返回结构化结果'),
      hasFailedMessage: text.includes('本次调查运行失败'),
      hasRunningWriteMessage: text.includes('后端仍在写入运行结果'),
      hasCoverage: text.includes('证据覆盖率'),
      evidenceCount: (text.match(/EVD-[0-9A-F]{8}/g) || []).length,
      errorLine: (text.match(/\\[SSL:[^\\n]{0,60}/) || text.match(/Invalid JSON[^\\n]{0,60}/) || [])[0] || null,
    };
  })()`);
  console.log(`[${index}] ${clicked}`);
  console.log(`     ${JSON.stringify(panel)}`);
}

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/diagnose.png`, Buffer.from(shot.data, "base64"));
console.log(`截图: ${outDir}/diagnose.png`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
