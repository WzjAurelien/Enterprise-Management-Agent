/**
 * 调试：打开已有的星港咖啡任务会话，点击证据编号，打印证据抽屉内的实际文本。
 * 用法：node scripts/cdp-evidence.mjs <cdpBase> <outDir>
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
await send("Emulation.setDeviceMetricsOverride", { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false });
await sleep(3500);

// 选择会话列表第一条（星港咖啡）
const session = await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('星港咖啡'));
  if (!b) return 'none';
  b.click();
  return b.textContent.trim().slice(0, 30);
})()`);
console.log("session clicked:", session);
await sleep(3000);

const chip = await evaluate(`(() => {
  const chip = Array.from(document.querySelectorAll('button')).find((x) => /^EV-DEMO-\\d+$/.test(x.textContent.trim()));
  if (!chip) return 'none';
  chip.click();
  return chip.textContent.trim();
})()`);
console.log("chip clicked:", chip);
await sleep(3000);

const drawerText = await evaluate(`(() => {
  const asides = Array.from(document.querySelectorAll('aside'));
  const drawer = asides.map((a) => a.innerText).sort((a, b) => b.length - a.length)[0] || '';
  return {
    drawerLength: drawer.length,
    skeleton: document.querySelectorAll('div.animate-sweep').length,
    hasEmptyState: drawer.includes('选择左侧证据条目'),
    hasPre: document.querySelectorAll('pre').length,
    tail: drawer.slice(-600),
  };
})()`);
console.log("--- drawer text ---");
console.log(JSON.stringify(drawerText, null, 2));

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/evidence-drawer.png`, Buffer.from(shot.data, "base64"));
console.log("screenshot:", `${outDir}/evidence-drawer.png`);

ws.close();
process.exit(0);

