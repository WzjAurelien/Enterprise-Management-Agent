/**
 * 页面巡检：逐页截图并断言关键内容是否渲染（首页驾驶舱 / 巡查与用量）。
 * 用法：node scripts/cdp-pages.mjs <cdpBase> <outDir>
 */
import { writeFileSync } from "node:fs";

const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const outDir = process.argv[3] ?? ".";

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
await send("Emulation.setDeviceMetricsOverride", {
  width: 1680,
  height: 1050,
  deviceScaleFactor: 1,
  mobile: false,
});

const check = async (path, name, expression, waitMs) => {
  await send("Page.navigate", { url: `http://127.0.0.1:5173/${path}` });
  await sleep(waitMs);
  const value = await evaluate(expression);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${outDir}/${name}.png`, Buffer.from(shot.data, "base64"));
  console.log(`${name}: ${JSON.stringify(value)}`);
};

await check(
  "#/",
  "home-check",
  `(() => {
    const t = document.body.innerText;
    const canvas = document.querySelector('canvas');
    const nums = Array.from(document.querySelectorAll('.num.text-3xl')).map((n) => n.innerText);
    return {
      canvas: canvas ? canvas.width + 'x' + canvas.height : 'none',
      counters: nums,
      statusDistribution: t.includes('已交付') && t.includes('部分完成'),
      monitoringPanel: t.includes('增量巡查'),
      tools: (t.match(/get_[a-z_]+/g) || []).length,
    };
  })()`,
  14000,
);

await check(
  "#/monitoring",
  "monitoring-check",
  `(() => {
    const t = document.body.innerText;
    return {
      config: t.includes('巡查配置') && t.includes('回看范围'),
      toggle: t.includes('启用定时巡查'),
      history: t.includes('巡查运行历史') && t.includes('异常未变化跳过'),
      usage: t.includes('模型调用明细') && t.includes('输入 Token'),
      rows: document.querySelectorAll('tbody tr').length,
    };
  })()`,
  9000,
);

ws.close();
process.exit(0);
