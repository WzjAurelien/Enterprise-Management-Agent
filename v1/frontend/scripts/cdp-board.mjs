/**
 * 验证看板图表勾选：默认三图 → 取消到单图（应占满整行）→ 全选 → 清空 → 持久化。
 * 用法：node scripts/cdp-board.mjs <cdpBase> <outDir>
 */
import { writeFileSync } from "node:fs";

const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const outDir = process.argv[3] ?? ".";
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

const state = `(() => {
  const cards = Array.from(document.querySelectorAll('section.panel')).filter((s) => s.querySelector('svg, .h-2'));
  const titles = Array.from(document.querySelectorAll('section h3')).map((h) => h.textContent.trim());
  const grid = document.querySelector('main .grid.gap-4:not([class*="sm:grid-cols-2"])')
    || Array.from(document.querySelectorAll('main div')).find((d) => d.style || d.className.includes('lg:grid-cols-2'));
  return {
    chartTitles: titles,
    chartCount: titles.length,
    selectedButtons: Array.from(document.querySelectorAll('button[aria-pressed="true"]')).map((b) => b.textContent.trim()),
  };
})()`;

const clickLabel = (label) => `(() => {
  const b = Array.from(document.querySelectorAll('button[aria-pressed]')).find((x) => x.textContent.trim().includes(${JSON.stringify(label)}));
  if (!b) return 'not-found';
  b.click();
  return 'clicked';
})()`;

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await ev("localStorage.setItem('maixu.channel.manual','real')");
await ev("localStorage.removeItem('maixu.board.charts.v1')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(6000);
console.log(`默认: ${JSON.stringify(await ev(state))}`);

// 取消两个，只留「订单交付缺口」
await ev(clickLabel("仓库库存"));
await sleep(600);
await ev(clickLabel("临期分布"));
await sleep(900);
console.log(`单图: ${JSON.stringify(await ev(state))}`);
const shot1 = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/board-single.png`, Buffer.from(shot1.data, "base64"));

// 全选
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '全选'); b && b.click(); return true; })()`);
await sleep(1200);
console.log(`全选: ${JSON.stringify(await ev(state))}`);

// 清空
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '清空'); b && b.click(); return true; })()`);
await sleep(900);
const empty = await ev(`(() => ({ hasEmptyState: document.body.innerText.includes('还没有选择图表'), persisted: localStorage.getItem('maixu.board.charts.v1') }))()`);
console.log(`清空: ${JSON.stringify(empty)}`);

// 刷新看是否持久化"清空"状态
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(5000);
const after = await ev(`(() => ({ hasEmptyState: document.body.innerText.includes('还没有选择图表'), stored: localStorage.getItem('maixu.board.charts.v1') }))()`);
console.log(`刷新后: ${JSON.stringify(after)}`);

// 恢复默认
await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('恢复默认')); b && b.click(); return true; })()`);
await sleep(1200);
const restored = await ev(state);
console.log(`恢复默认: chartCount=${restored.chartCount} 选中=${JSON.stringify(restored.selectedButtons)}`);
const shot2 = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/board-restored.png`, Buffer.from(shot2.data, "base64"));
console.log(`截图: board-single.png / board-restored.png`);

await ev("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
