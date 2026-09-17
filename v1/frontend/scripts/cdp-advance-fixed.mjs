/**
 * 验证修复：沙盒推进不再冻住界面。
 * 用真实鼠标事件（走浏览器命中测试）走一遍：打开弹窗 → 推进 1 天 → 关闭 → 点导航。
 * 用法：node scripts/cdp-advance-fixed.mjs <cdpBase>
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
  }
});
await new Promise((r, j) => {
  ws.addEventListener("open", r, { once: true });
  ws.addEventListener("error", j, { once: true });
});
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error("timeout " + method)); }
    }, 180000);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ev(x) {
  const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function realClick(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(500);
}
async function centerOfButton(text) {
  return ev(`(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => (x.innerText||'').includes(${JSON.stringify(text)}));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) };
  })()`);
}
/** 导航是否可点（用命中测试判断，不真的点击） */
const NAV_CLICKABLE = `(() => {
  const a = Array.from(document.querySelectorAll('header a')).find((x) => x.innerText.includes('系统能力'));
  if (!a) return { found: false };
  const r = a.getBoundingClientRect();
  const el = document.elementFromPoint(Math.round(r.left + r.width/2), Math.round(r.top + r.height/2));
  return { found: true, clickable: a === el || a.contains(el), hit: el ? el.tagName + '.' + (el.className||'').toString().split(' ')[0] : null };
})()`;

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await ev("localStorage.setItem('maixu.channel.manual','sandbox')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(6500);

const badge = await centerOfButton("演示沙盒");
console.log(`通道徽标: ${JSON.stringify(badge)}`);
await realClick(badge.x, badge.y);
await sleep(2200);
console.log(`弹窗已开: ${await ev(`document.body.innerText.includes('推进 1 天')`)}`);
console.log(`巡查按钮存在: ${await ev(`document.body.innerText.includes('立即执行一次巡查')`)}`);

const advanceBtn = await centerOfButton("推进 1 天");
console.log(`推进按钮: ${JSON.stringify(advanceBtn)}`);
const started = Date.now();
await realClick(advanceBtn.x, advanceBtn.y);

// 轮询直到出现"已推进到"
let appeared = false;
for (let i = 0; i < 20; i += 1) {
  await sleep(1000);
  appeared = await ev(`document.body.innerText.includes('已推进到')`);
  if (appeared) break;
}
console.log(`推进返回耗时: ${((Date.now() - started) / 1000).toFixed(1)}s  显示结果块: ${appeared}`);
console.log(`结果文案: ${JSON.stringify((await ev(`(() => { const t = document.body.innerText; const i = t.indexOf('已推进到'); return i < 0 ? null : t.slice(i, i + 150).replace(/\\n/g, ' '); })()`)))}`);
console.log(`过程中导航是否可点: ${JSON.stringify(await ev(NAV_CLICKABLE))}`);

const closeBtn = await centerOfButton("关闭");
await realClick(closeBtn.x, closeBtn.y);
await sleep(1500);
console.log(`关闭后导航: ${JSON.stringify(await ev(NAV_CLICKABLE))}`);
const nav = await ev(`(() => {
  const a = Array.from(document.querySelectorAll('header a')).find((x) => x.innerText.includes('系统能力'));
  if (!a) return null;
  const r = a.getBoundingClientRect();
  return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) };
})()`);
if (!nav) { console.log("找不到导航链接"); ws.close(); process.exit(0); }
await realClick(nav.x, nav.y);
await sleep(2500);
console.log(`真实点击导航后 hash: ${await ev("location.hash")}`);

await ev("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
