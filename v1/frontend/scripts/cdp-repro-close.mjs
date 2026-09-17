/**
 * 复现：巡查记录打开抽屉 → 关闭 → 再次点击行。
 * 用 elementFromPoint 找出到底是谁在拦截点击。
 * 用法：node scripts/cdp-repro-close.mjs <cdpBase>
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";

const created = await (
  await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })
).json();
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
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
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
await send("Emulation.setDeviceMetricsOverride", {
  width: 1440,
  height: 1000,
  deviceScaleFactor: 1,
  mobile: false,
});

await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/monitoring" });
await sleep(7000);

const probe = `(() => {
  const rows = Array.from(document.querySelectorAll('tbody tr'));
  const row = rows.find((r) => r.innerText.includes('查看过程'));
  if (!row) return { error: 'no-row' };
  const rect = row.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const el = document.elementFromPoint(x, y);
  return {
    rowFound: true,
    point: [Math.round(x), Math.round(y)],
    hitTag: el ? el.tagName : null,
    hitText: el ? (el.innerText || '').replace(/\\s+/g, ' ').slice(0, 50) : null,
    hitIsInsideRow: el ? row.contains(el) : false,
  };
})()`;

console.log("=== 1) 关闭前 ===");
console.log(JSON.stringify(await evaluate(probe), null, 2));

// 打开抽屉
await evaluate(`(() => {
  const rows = Array.from(document.querySelectorAll('tbody tr'));
  const row = rows.find((r) => r.innerText.includes('查看过程'));
  row.click();
  return true;
})()`);
await sleep(4000);
console.log(`抽屉已打开: ${await evaluate(`Array.from(document.querySelectorAll('aside')).some((a) => a.innerText.includes('审计时间线'))`)}`);

// 用"关闭"按钮关闭
const closed = await evaluate(`(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  const b = btns.find((x) => x.textContent.trim() === '关闭');
  if (!b) return 'no-close-button';
  b.click();
  return 'clicked';
})()`);
console.log(`点击关闭: ${closed}`);
await sleep(4000);

console.log("=== 2) 关闭后 ===");
console.log(JSON.stringify(await evaluate(probe), null, 2));

const leftovers = await evaluate(`(() => {
  const fixed = Array.from(document.querySelectorAll('*')).filter((el) => {
    const s = getComputedStyle(el);
    return (s.position === 'fixed' || s.position === 'absolute')
      && s.display !== 'none'
      && s.visibility !== 'hidden'
      && parseFloat(s.opacity || '1') > 0.01
      && el.getBoundingClientRect().width > window.innerWidth * 0.8
      && el.getBoundingClientRect().height > window.innerHeight * 0.8;
  });
  return {
    drawerStillInDom: Array.from(document.querySelectorAll('aside')).filter((a) => a.innerText.includes('审计时间线')).length,
    bigOverlays: fixed.map((el) => ({
      tag: el.tagName,
      cls: (el.className || '').toString().slice(0, 90),
      z: getComputedStyle(el).zIndex,
      opacity: getComputedStyle(el).opacity,
      pointerEvents: getComputedStyle(el).pointerEvents,
    })),
  };
})()`);
console.log("=== 大尺寸浮层残留 ===");
console.log(JSON.stringify(leftovers, null, 2));

// 再点一次，看是否还能打开
const second = await evaluate(`(() => {
  const rows = Array.from(document.querySelectorAll('tbody tr'));
  const row = rows.find((r) => r.innerText.includes('查看过程'));
  if (!row) return 'no-row';
  row.click();
  return 'clicked';
})()`);
await sleep(4000);
const reopened = await evaluate(
  `Array.from(document.querySelectorAll('aside')).some((a) => a.innerText.includes('审计时间线'))`,
);
console.log(`=== 3) 第二次点击: ${second}，抽屉是否打开: ${reopened} ===`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
