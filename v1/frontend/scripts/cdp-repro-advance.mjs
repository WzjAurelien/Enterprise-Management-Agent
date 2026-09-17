const cdpBase = "http://127.0.0.1:9222";
const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1; const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((r, j) => { ws.addEventListener("open", r, { once: true }); ws.addEventListener("error", j, { once: true }); });
function send(method, params = {}) { const id = nextId++; ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error("timeout " + method)); } }, 240000); }); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ev(x) { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; }
async function realClick(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(500);
}
async function centerOf(t) {
  return ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => (x.innerText||'').includes(${JSON.stringify(t)})); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.left+r.width/2), y: Math.round(r.top+r.height/2) }; })()`);
}
const INTERACTIVE = `(() => {
  const b = Array.from(document.querySelectorAll('header a')).find((x) => x.innerText.includes('系统能力'));
  if (!b) return { ok: false, why: 'no-nav' };
  const r = b.getBoundingClientRect();
  const el = document.elementFromPoint(Math.round(r.left+r.width/2), Math.round(r.top+r.height/2));
  return { ok: b.contains(el) || el === b, hit: el ? el.tagName + '.' + (el.className||'').toString().split(' ')[0] : null };
})()`;

await send("Runtime.enable"); await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" }); await sleep(2500);
await ev("localStorage.setItem('maixu.channel.manual','sandbox')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" }); await sleep(6500);
console.log("通道:", await ev("localStorage.getItem('maixu.channel.manual')"));

console.log("header 按钮列表:", JSON.stringify(await ev(`Array.from(document.querySelectorAll('header button')).map((b) => b.innerText.trim())`)));
const dlg = await centerOf("演示沙盒") || await centerOf("真实连接") || await centerOf("离线演示");
if (!dlg) { console.log("找不到数据来源按钮"); process.exit(1); }
await realClick(dlg.x, dlg.y); await sleep(2500);
console.log("弹窗已开，含推进按钮:", await ev(`document.body.innerText.includes('推进 7 天')`));

const adv = await centerOf("推进 7 天");
console.log("推进 7 天坐标:", JSON.stringify(adv));
if (adv) {
  await realClick(adv.x, adv.y);
  console.log("已点击，等待请求结束…");
  for (let i = 1; i <= 24; i += 1) {
    await sleep(5000);
    const txt = await ev(`(() => { const el = Array.from(document.querySelectorAll('div')).find((d) => d.innerText && d.innerText.includes('已推进到') || (d.innerText||'').includes('余额不足') || (d.innerText||'').includes('Unexpected token') || (d.innerText||'').includes('内部错误')); return el ? el.innerText.slice(0,200) : null; })()`);
    const busy = await ev(`!!Array.from(document.querySelectorAll('button')).find((b) => b.disabled && b.innerText.includes('推进'))`);
    if (txt || !busy) { console.log(`第 ${i*5}s 结果:`, JSON.stringify(txt)); break; }
    if (i % 3 === 0) console.log(`  …等待中 ${i*5}s`);
  }
  const inter = await ev(INTERACTIVE);
  console.log("失败后导航是否可点:", JSON.stringify(inter));
  const closeBtn = await centerOf("关闭");
  if (closeBtn) { await realClick(closeBtn.x, closeBtn.y); await sleep(2000); }
  console.log("关闭弹窗后:", JSON.stringify(await ev(INTERACTIVE)));
  const nav = await centerOf("系统能力");
  if (nav) { await realClick(nav.x, nav.y); await sleep(2500); console.log("点击系统能力后 hash:", await ev("location.hash")); }
}
await ev("localStorage.removeItem('maixu.channel.manual')");
ws.close(); process.exit(0);
