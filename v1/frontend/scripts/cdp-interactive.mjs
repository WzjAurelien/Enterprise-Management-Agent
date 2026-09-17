/**
 * 交互性真检测：用 CDP 派发真实鼠标事件（而不是 element.click()），
 * 逐个打开/关闭弹层，检查页面是否还能响应点击。
 *
 * 为什么不用 element.click()：它绕过命中测试，即使有遮罩挡住也会"成功"。
 * 真鼠标事件走浏览器命中测试，能真实反映"点不动"。
 *
 * 用法：node scripts/cdp-interactive.mjs <cdpBase>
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
      if (pending.has(id)) { pending.delete(id); reject(new Error(`timeout ${method}`)); }
    }, 60_000);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ev(x) {
  const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
/** 真实鼠标点击：先移动再按下抬起 */
async function realClick(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(400);
}
/** 找到某个按钮的中心坐标 */
async function centerOf(matcher) {
  return ev(`(() => {
    const b = Array.from(document.querySelectorAll('button,a')).find((x) => (x.innerText||'').includes(${JSON.stringify(matcher)}));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
}
/** 报告当前状态与命中情况 */
const REPORT = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const at = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return 'null';
    return el.tagName + (el.className ? '.' + el.className.toString().split(' ').slice(0, 2).join('.') : '');
  };
  const stack = document.elementsFromPoint(vw - 200, 30).slice(0, 4).map((el) => el.tagName + '.' + (el.className||'').toString().split(' ')[0]);
  return {
    navHit: at(vw - 200, 30),
    stackAtHeader: stack,
    overlays: Array.from(document.querySelectorAll('div')).filter((d) => {
      const s = getComputedStyle(d); const r = d.getBoundingClientRect();
      return s.position === 'fixed' && r.width > vw * 0.9 && r.height > vh * 0.9 && s.display !== 'none';
    }).length,
    dialogText: document.body.innerText.includes('数据来源'),
    hash: location.hash,
  };
})()`;

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await ev("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(6000);
console.log(`基线: ${JSON.stringify(await ev(REPORT))}`);

// 用真实鼠标点导航「经营助手」
const navPoint = await centerOf("经营助手");
console.log(`\n导航按钮坐标: ${JSON.stringify(navPoint)}`);
if (navPoint) {
  await realClick(navPoint.x, navPoint.y);
  await sleep(2500);
  const after = await ev(REPORT);
  console.log(`真实点击导航后: hash=${after.hash} ${after.hash.includes("assistant") ? "✓ 跳转成功" : "✗ 未跳转（点击被拦截或在等待）"}`);
}

// 回到看板，用真实鼠标打开数据来源弹窗
const homePoint = await centerOf("经营看板");
if (homePoint) { await realClick(homePoint.x, homePoint.y); await sleep(2500); }
const dialogPoint = await centerOf("真实连接");
console.log(`\n数据来源按钮坐标: ${JSON.stringify(dialogPoint)}`);
if (dialogPoint) {
  await realClick(dialogPoint.x, dialogPoint.y);
  await sleep(1500);
  console.log(`打开弹窗后: ${JSON.stringify(await ev(REPORT))}`);
  // 用真实鼠标点右上角（应命中遮罩 → 关闭弹窗）
  await realClick(1200, 500);
  await sleep(1500);
  const closed = await ev(REPORT);
  console.log(`点遮罩后: dialogText=${closed.dialogText} overlays=${closed.overlays}`);
  // 再真实点一次导航，确认恢复可点
  const nav2 = await centerOf("经营助手");
  if (nav2) {
    await realClick(nav2.x, nav2.y);
    await sleep(2500);
    const h = await ev("location.hash");
    console.log(`关闭后再次真实点击导航: hash=${h} ${h.includes("assistant") ? "✓ 可点" : "✗ 仍不可点"}`);
  }
}

await ev("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
