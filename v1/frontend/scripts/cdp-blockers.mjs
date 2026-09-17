/**
 * 全站点击拦截体检：逐个打开/关闭每个弹层，检查是否留下不可见的点击拦截层。
 *
 * 判据：position 为 fixed/absolute、覆盖视口大片区域、pointer-events 不是 none，
 * 但视觉上不可见（opacity≈0 / visibility:hidden / 尺寸为 0 之外的情形）。
 * 用法：node scripts/cdp-blockers.mjs <cdpBase>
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

/** 扫描所有可能拦截点击的元素 */
const SCAN = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const hits = [];
  document.querySelectorAll('*').forEach((el) => {
    const s = getComputedStyle(el);
    if (s.display === 'none') return;
    if (s.pointerEvents === 'none') return;
    if (s.visibility === 'hidden') return;
    const r = el.getBoundingClientRect();
    if (r.width < vw * 0.5 || r.height < vh * 0.5) return;
    const opacity = parseFloat(s.opacity || '1');
    // 记录覆盖半屏以上、且不可见的元素
    if (opacity < 0.05) {
      hits.push({
        tag: el.tagName,
        cls: (el.className || '').toString().slice(0, 90),
        opacity: s.opacity,
        z: s.zIndex,
        pos: s.position,
        pe: s.pointerEvents,
        box: [Math.round(r.width), Math.round(r.height)],
      });
    }
  });
  // 找出当前视口中心与几个关键点实际命中的元素
  const probe = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return el ? el.tagName + '.' + (el.className || '').toString().split(' ')[0] : null;
  };
  return {
    invisibleBlockers: hits,
    centerHit: probe(vw / 2, vh / 2),
    topLeftNavHit: probe(120, 30),
    headerHit: probe(vw - 120, 30),
    dialogCount: document.querySelectorAll('[class*="fixed"][class*="inset-0"]').length,
  };
})()`;

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await ev("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(5500);

console.log(`基线: ${JSON.stringify(await ev(SCAN))}`);

// 1) 打开数据来源弹窗，再关掉
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('真实连接')); b && b.click(); return !!b; })()`);
await sleep(2000);
console.log(`\n数据来源弹窗打开: dialogCount=${(await ev(SCAN)).dialogCount}`);
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '关闭'); b && b.click(); return !!b; })()`);
await sleep(2500);
console.log(`关闭后: ${JSON.stringify(await ev(SCAN))}`);

// 2) 打开过程抽屉，再关掉
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('查看过程')); b && b.click(); return !!b; })()`);
await sleep(3500);
console.log(`\n过程抽屉打开: dialogCount=${(await ev(SCAN)).dialogCount}`);
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '关闭'); b && b.click(); return !!b; })()`);
await sleep(2500);
console.log(`关闭后: ${JSON.stringify(await ev(SCAN))}`);

// 3) 用 Esc 关闭情况：打开抽屉后按 Esc
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('查看过程')); b && b.click(); return !!b; })()`);
await sleep(3000);
await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await sleep(2500);
console.log(`\nEsc 关闭后: ${JSON.stringify(await ev(SCAN))}`);

// 4) 点击遮罩关闭
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('查看过程')); b && b.click(); return !!b; })()`);
await sleep(3000);
const overlayClicked = await ev(`(() => {
  // 遮罩是一个 aria-label=关闭 的按钮，点它左边缘即可
  const b = document.querySelector('button[aria-label="关闭"]');
  if (!b) return 'no-overlay';
  b.click();
  return 'clicked';
})()`);
await sleep(2500);
console.log(`\n点遮罩关闭(${overlayClicked}): ${JSON.stringify(await ev(SCAN))}`);

await ev("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
