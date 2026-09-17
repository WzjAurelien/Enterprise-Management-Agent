/**
 * 诊断：打开指定页面，读取控制台错误与 DOM 实际内容。
 * 用法：node scripts/cdp-errors.mjs <cdpBase> <页面路径>
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const path = process.argv[3] ?? "#/monitoring";

const created = await (
  await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })
).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
const consoleErrors = [];
const pageErrors = [];

ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    consoleErrors.push(
      (message.params.args || [])
        .map((a) => a.value ?? a.description ?? a.type)
        .join(" ")
        .slice(0, 300),
    );
  }
  if (message.method === "Runtime.exceptionThrown") {
    const d = message.params.exceptionDetails;
    pageErrors.push((d.exception?.description ?? d.text ?? "").slice(0, 600));
  }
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
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: `http://127.0.0.1:5173/${path}` });
await sleep(6000);

const dom = await evaluate(`(() => {
  const main = document.querySelector('main');
  return {
    mainTextLength: (main?.innerText || '').length,
    mainText: (main?.innerText || '').slice(0, 200),
    mainChildCount: main?.children.length ?? 0,
    bodyHeight: document.body.scrollHeight,
  };
})()`);

console.log(`路径: ${path}`);
console.log(`DOM: ${JSON.stringify(dom, null, 2)}`);
console.log(`控制台错误 (${consoleErrors.length}):`);
consoleErrors.forEach((e) => console.log(`  - ${e}`));
console.log(`未捕获异常 (${pageErrors.length}):`);
pageErrors.forEach((e) => console.log(`  - ${e}`));

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
