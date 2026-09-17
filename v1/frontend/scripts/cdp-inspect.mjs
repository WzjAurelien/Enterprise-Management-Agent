/**
 * 诊断：读取指定会话页面里"任务状态卡"的实际渲染文本与探针状态。
 * 用法：node scripts/cdp-inspect.mjs <cdpBase> <sessionId>
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const sessionId = process.argv[3] ?? "";

const list = await (await fetch(`${cdpBase}/json/list`)).json();
const page = list.find((item) => item.type === "page" && item.url.includes("5173"));
if (!page) {
  console.log("没有找到已打开的前端页面");
  process.exit(1);
}
console.log(`目标页面: ${page.url}`);

const ws = new WebSocket(page.webSocketDebuggerUrl);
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

// 强制重新加载以便看到最新代码的结果
await send("Page.navigate", {
  url: `http://127.0.0.1:5173/#/assistant?session=${sessionId}`,
});
await sleep(8000);

const probe = await evaluate("JSON.stringify(window.__mxAssistant || null)");
console.log(`探针: ${probe}`);

const cardText = await evaluate(`(() => {
  const text = document.body.innerText;
  const start = text.indexOf('待审批');
  const fallback = text.indexOf('没有返回结构化结果');
  return {
    hasCoverage: text.includes('证据覆盖率'),
    hasNoResultMessage: fallback >= 0,
    hasFailedMessage: text.includes('本次调查运行失败'),
    hasDegradedMessage: text.includes('方案生成已降级'),
    hasInspector: text.includes('审计时间线'),
    hasPlanTab: text.includes('调查计划'),
    snippet: start >= 0 ? text.slice(start, start + 260) : text.slice(Math.max(0, fallback - 120), fallback + 160),
  };
})()`);
console.log(JSON.stringify(cardText, null, 2));

ws.close();
process.exit(0);
