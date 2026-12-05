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
await sleep(11000);
const info = await ev(`(() => {
  const nodes = [];
  document.querySelectorAll('main *').forEach((e) => {
    if (e.children.length) return;
    const t = (e.textContent || '').trim();
    if (!t) return;
    const r = e.getBoundingClientRect();
    if (r.height === 0) return;
    nodes.push({ t: t.slice(0, 66), top: Math.round(r.top) });
  });
  nodes.sort((a, b) => a.top - b.top);
  return {
    visibleFromTop: nodes.filter((n) => n.top >= 0 && n.top < 700).slice(0, 8),
    oldHeadingPresent: document.body.innerText.includes('经营问题需要优先关注'),
  };
})()`);
console.log(JSON.stringify(info, null, 2));
const shot = await send("Page.captureScreenshot", { format: "png" });
const fs = await import("node:fs");
const screenshotDir = new URL("../../../.shots/", import.meta.url);
fs.mkdirSync(screenshotDir, { recursive: true });
fs.writeFileSync(new URL("answer-first2.png", screenshotDir), Buffer.from(shot.data, "base64"));
console.log("截图已保存");
ws.close(); process.exit(0);
