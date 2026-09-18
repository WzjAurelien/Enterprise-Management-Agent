const cdpBase = "http://127.0.0.1:9222";
const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1; const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((r, j) => { ws.addEventListener("open", r, { once: true }); ws.addEventListener("error", j, { once: true }); });
function send(method, params = {}) { const id = nextId++; ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error("timeout")); } }, 90000); }); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ev(x) { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; }
await send("Runtime.enable"); await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" }); await sleep(2500);
await ev("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/assistant?mission=MSN-20260918-BBAA3D29F5" });
await sleep(10000);
const info = await ev(`(() => {
  const main = document.querySelector('main');
  const node = Array.from(main.querySelectorAll('*')).find((e) => e.children.length === 0 && (e.textContent||'').includes('该批次的投诉涉及'));
  if (!node) return { found: false };
  const s = getComputedStyle(node);
  const r = node.getBoundingClientRect();
  // 逐级向上找被裁剪/隐藏的祖先
  const blockers = [];
  let cur = node;
  while (cur && cur !== main.parentElement) {
    const cs = getComputedStyle(cur);
    const cr = cur.getBoundingClientRect();
    if (cs.display === 'none' || cs.visibility === 'hidden' || cr.height === 0 || cs.overflow === 'hidden') {
      blockers.push({ tag: cur.tagName, cls: (cur.className||'').toString().slice(0,80), display: cs.display, vis: cs.visibility, h: Math.round(cr.height), overflow: cs.overflow, maxH: cs.maxHeight });
    }
    cur = cur.parentElement;
  }
  return {
    found: true,
    text: node.textContent.slice(0, 60),
    box: { top: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width) },
    style: { display: s.display, vis: s.visibility, opacity: s.opacity, color: s.color, fontSize: s.fontSize, overflow: s.overflow },
    blockers,
    scrollTop: main.scrollTop,
  };
})()`);
console.log(JSON.stringify(info, null, 2));
ws.close(); process.exit(0);
