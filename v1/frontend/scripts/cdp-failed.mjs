/**
 * 失败会话渲染验证：打开指定会话，确认展示的是失败原因而不是空白面板。
 * 用法：node scripts/cdp-failed.mjs <cdpBase> <sessionId> <outDir>
 */
import { writeFileSync } from "node:fs";

const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const sessionId = process.argv[3];
const outDir = process.argv[4] ?? ".";

const target = await (
  await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })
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
    }, 60_000);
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

await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", {
  url: `http://127.0.0.1:5173/#/assistant?session=${sessionId}`,
});
await sleep(7000);

const state = await evaluate(`(() => {
  const text = document.body.innerText;
  return {
    missionNo: (text.match(/MSN-\\d{8}-[0-9A-F]+/g) || []).slice(-1)[0] || null,
    noResultMessage: text.includes('没有返回结构化结果'),
    failedMessage: text.includes('本次调查运行失败'),
    hasFailureReason: text.includes('SSL') || text.includes('Invalid JSON') || text.includes('expected'),
    lookupMissed: text.includes('没有可关联的任务记录'),
    hasInspector: text.includes('审计时间线'),
  };
})()`);
console.log(JSON.stringify(state, null, 2));

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/failed-session.png`, Buffer.from(shot.data, "base64"));
console.log(`截图: ${outDir}/failed-session.png`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
