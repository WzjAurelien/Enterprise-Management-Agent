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
  // 找出包含"该批次的投诉涉及"的节点
  const hit = Array.from(main.querySelectorAll('*')).find((e) => e.children.length === 0 && (e.textContent||'').includes('该批次的投诉涉及'));
  const chain = [];
  let cur = main.firstElementChild;
  let depth = 0;
  while (cur && depth < 12) {
    chain.push({ tag: cur.tagName, cls: (cur.className||'').toString().slice(0,70), text: (cur.innerText||'').replace(/\\s+/g,' ').slice(0, 50) });
    cur = cur.firstElementChild; depth += 1;
  }
  return {
    summaryNodeFound: Boolean(hit),
    summaryText: hit ? hit.textContent.slice(0, 80) : null,
    mainTextStart: (main.innerText || '').replace(/\\s+/g,' ').slice(0, 120),
    tree: chain,
  };
})()`);
console.log(JSON.stringify(info, null, 2));
ws.close(); process.exit(0);
