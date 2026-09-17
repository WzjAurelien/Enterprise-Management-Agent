/**
 * 定位关闭后残留的遮挡元素。
 * 用法：node scripts/cdp-overlay.mjs <cdpBase>
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const m = JSON.parse(event.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) reject(new Error(JSON.stringify(m.error)));
    else resolve(m.result);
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
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`timeout ${method}`));
      }
    }, 60_000);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/monitoring" });
await sleep(7000);

await evaluate(`(() => {
  const row = Array.from(document.querySelectorAll('tbody tr')).find((r) => r.innerText.includes('查看过程'));
  row.click(); return true;
})()`);
await sleep(3500);
await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '关闭');
  b.click(); return true;
})()`);
await sleep(4000);

const info = await evaluate(`(() => {
  const el = document.elementFromPoint(993, 372);
  const chain = [];
  let cur = el;
  while (cur && chain.length < 8) {
    const s = getComputedStyle(cur);
    const r = cur.getBoundingClientRect();
    chain.push({
      tag: cur.tagName,
      cls: (cur.className || '').toString().slice(0, 120),
      z: s.zIndex,
      pos: s.position,
      pe: s.pointerEvents,
      op: s.opacity,
      box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      text: (cur.innerText || '').replace(/\\s+/g, ' ').slice(0, 40),
    });
    cur = cur.parentElement;
  }
  const asides = Array.from(document.querySelectorAll('aside')).map((a) => {
    const s = getComputedStyle(a);
    const r = a.getBoundingClientRect();
    return {
      cls: (a.className || '').toString().slice(0, 140),
      pe: s.pointerEvents,
      op: s.opacity,
      transform: s.transform,
      display: s.display,
      box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      hasInspector: a.innerText.includes('审计时间线'),
    };
  });
  return { chain, asides };
})()`);
console.log(JSON.stringify(info, null, 2));

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
