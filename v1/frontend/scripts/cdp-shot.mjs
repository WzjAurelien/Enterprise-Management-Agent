/**
 * 截图：按页面截取当前 UI，用于人工核对风格。
 * 用法：node scripts/cdp-shot.mjs <cdpBase> <outDir> [页面路径...]
 */
import { writeFileSync } from "node:fs";

const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const outDir = process.argv[3] ?? ".";
const pages = process.argv.slice(4);
const targets = pages.length
  ? pages
  : ["#/", "#/assistant", "#/missions", "#/monitoring"];

const created = await (
  await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })
).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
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
  const result = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1600,
  height: 1100,
  deviceScaleFactor: 1,
  mobile: false,
});

// 强制真实连接，避免截到离线演示的假数据
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");

for (const path of targets) {
  await send("Page.navigate", { url: `http://127.0.0.1:5173/${path}` });
  await sleep(5000);
  const bodyBg = await evaluate(
    "getComputedStyle(document.body).backgroundColor + ' / ' + getComputedStyle(document.body).color",
  );
  const name = path.replace(/[#/?=&]/g, "_") || "root";
  const shot = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${outDir}/ui-${name}.png`, Buffer.from(shot.data, "base64"));
  console.log(`${path.padEnd(16)} body颜色=${bodyBg}  -> ui-${name}.png`);
}

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
