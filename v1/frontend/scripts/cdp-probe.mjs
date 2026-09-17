/**
 * 诊断：逐个点击会话，读取 window.__mxAssistant 探针，定位"面板没渲染结果"的时序问题。
 * 用法：node scripts/cdp-probe.mjs <cdpBase>
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";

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
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/assistant" });
await sleep(5000);

const count = await evaluate(
  `Array.from(document.querySelectorAll('button')).filter((b) => /\\d+ 轮/.test(b.textContent)).length`,
);
console.log(`会话条数: ${count}`);

for (let index = 0; index < count; index += 1) {
  const label = await evaluate(`(() => {
    const b = Array.from(document.querySelectorAll('button')).filter((x) => /\\d+ 轮/.test(x.textContent))[${index}];
    if (!b) return null;
    b.click();
    return b.textContent.trim().slice(0, 26);
  })()`);
  if (label === null) continue;
  await sleep(4500);
  const probe = await evaluate("JSON.stringify(window.__mxAssistant)");
  const parsed = JSON.parse(probe);
  console.log(`\n[${index}] ${label}`);
  console.log(`    sessionId=${parsed.sessionId}`);
  console.log(`    sessionMissionNos=${JSON.stringify(parsed.sessionMissionNos)}`);
  console.log(`    resolved=${parsed.resolvedMissionNo} hasResult=${parsed.resolvedHasResult}`);
  console.log(`    active=${parsed.activeMissionNo} status=${parsed.activeStatus} runStatus=${parsed.activeResultRunStatus} hasResult=${parsed.activeHasResult}`);
  console.log(`    displayed=${parsed.displayedMissionNo} status=${parsed.displayedStatus} missionParam=${parsed.missionParam}`);
}

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
