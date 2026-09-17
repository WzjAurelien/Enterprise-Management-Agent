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
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" }); await sleep(4000);

console.log("=== 逐个入场的延迟（前 7 项）===");
console.log(await ev(`(() => {
  const list = document.querySelector('.stagger-list');
  if (!list) return 'no-list';
  return Array.from(list.children).slice(0, 7).map((el, i) => \`第\${i+1}项 delay=\${getComputedStyle(el).animationDelay}\`).join('\\n');
})()`));

// 打开抽屉，确认滑入动画在播放
await ev(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('查看过程'));
  if (b) b.click();
  return Boolean(b);
})()`);
await sleep(300);
console.log("\n=== 抽屉打开瞬间的动画 ===");
console.log(await ev(`(() => {
  const a = document.querySelector('.anim-slide-in-right');
  if (!a) return 'no-drawer';
  const cs = getComputedStyle(a);
  return JSON.stringify({ animationName: cs.animationName, duration: cs.animationDuration, transform: cs.transform.slice(0, 40) });
})()`));
await sleep(1500);
console.log("打开 1.5 秒后:", await ev(`(() => {
  const a = document.querySelector('.anim-slide-in-right');
  if (!a) return 'no-drawer';
  return getComputedStyle(a).transform;
})()`));
await ev("localStorage.removeItem('maixu.channel.manual')");
ws.close(); process.exit(0);
