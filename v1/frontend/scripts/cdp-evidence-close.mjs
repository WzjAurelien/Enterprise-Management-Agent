/**
 * 验证证据抽屉：打开 → 关闭 → 是否残留遮挡层。
 * 用法：node scripts/cdp-evidence-close.mjs <cdpBase>
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  }
});
await new Promise((res, rej) => {
  ws.addEventListener("open", res, { once: true });
  ws.addEventListener("error", rej, { once: true });
});
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error(`timeout ${method}`)); }
    }, 60_000);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
const overlayCount = `(() => {
  const all = Array.from(document.querySelectorAll('div,button'));
  const big = all.filter((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.position === 'fixed' && s.display !== 'none'
      && parseFloat(s.opacity || '1') < 0.05
      && r.width > window.innerWidth * 0.8 && r.height > window.innerHeight * 0.8
      && s.pointerEvents !== 'none';
  });
  return {
    invisibleBlockers: big.length,
    drawerInDom: Array.from(document.querySelectorAll('aside')).filter((a) => a.innerText.includes('SHA-256')).length,
  };
})()`;

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
// 进入最近一条任务的助手页，让右侧面板出现并点开证据链
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/assistant" });
await sleep(7000);
await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => /\\d+ 轮/.test(x.textContent));
  if (b) b.click();
  return true;
})()`);
await sleep(6000);

const chip = await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => /^EV[DO]-/.test(x.textContent.trim()));
  if (!b) return 'no-chip';
  b.click();
  return b.textContent.trim();
})()`);
console.log(`点击证据编号: ${chip}`);
await sleep(4500);
console.log(`打开后: ${JSON.stringify(await evaluate(overlayCount))}`);

const closed = await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('关闭'));
  if (!b) return 'no-close';
  b.click();
  return 'clicked';
})()`);
console.log(`点击关闭: ${closed}`);
await sleep(3000);
console.log(`关闭后: ${JSON.stringify(await evaluate(overlayCount))}`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
