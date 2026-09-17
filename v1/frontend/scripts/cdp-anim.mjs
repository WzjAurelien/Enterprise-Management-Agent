const cdpBase = "http://127.0.0.1:9222";
const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1; const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((r, j) => { ws.addEventListener("open", r, { once: true }); ws.addEventListener("error", j, { once: true }); });
function send(method, params = {}) { const id = nextId++; ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error("timeout")); } }, 60000); }); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ev(x) { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; }
await send("Runtime.enable"); await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" }); await sleep(2500);
await ev("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" }); await sleep(2500);
const info = await ev(`(() => {
  const lists = document.querySelectorAll('.stagger-list');
  const first = lists[0];
  const kid = first ? first.firstElementChild : null;
  const cs = kid ? getComputedStyle(kid) : null;
  const drawer = document.querySelector('.anim-slide-in-right');
  return {
    staggerLists: lists.length,
    firstChildAnimation: cs ? cs.animationName : null,
    firstChildDelay: cs ? cs.animationDelay : null,
    drawerClassPresent: Boolean(document.querySelector('.anim-slide-in-right')),
    fadeOnRoute: Boolean(document.querySelector('.anim-fade')),
  };
})()`);
console.log(JSON.stringify(info, null, 2));
ws.close(); process.exit(0);
