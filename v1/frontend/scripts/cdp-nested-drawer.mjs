/**
 * 嵌套抽屉验证：过程抽屉 → 证据抽屉 → 逐个关闭 → 确认无残留遮挡。
 * 用法：node scripts/cdp-nested-drawer.mjs <cdpBase> <outDir>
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
await new Promise((res, rej) => {
  ws.addEventListener("open", res, { once: true });
  ws.addEventListener("error", rej, { once: true });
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
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
const state = `(() => {
  const overlays = Array.from(document.querySelectorAll('div,button')).filter((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.position === 'fixed' && s.display !== 'none'
      && r.width > window.innerWidth * 0.8 && r.height > window.innerHeight * 0.8
      && s.pointerEvents !== 'none' && parseFloat(s.opacity || '1') < 0.05;
  });
  return {
    invisibleBlockers: overlays.length,
    processDrawer: Array.from(document.querySelectorAll('aside')).filter((a) => a.innerText.includes('审计时间线')).length,
    evidenceDrawer: Array.from(document.querySelectorAll('aside')).filter((a) => a.innerText.includes('SHA-256')).length,
  };
})()`;

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/assistant" });
await sleep(7000);

// 用任务档打开一个已完成任务的过程抽屉
await evaluate(`(() => {
  const tabs = Array.from(document.querySelectorAll('button')).filter((b) => b.textContent.trim() === '任务');
  if (tabs[0]) tabs[0].click();
  return true;
})()`);
await sleep(3500);
await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('查看过程'));
  if (b) b.click();
  return true;
})()`);
await sleep(5500);
console.log(`打开过程抽屉后: ${JSON.stringify(await evaluate(state))}`);

// 切到证据发现，点一个证据编号
await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '证据发现');
  if (b) b.click();
  return true;
})()`);
await sleep(2500);
const chip = await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => /^(EV|EVD)[-A-Z0-9]*\\d/.test(x.textContent.trim()));
  if (!b) return 'no-chip';
  b.click();
  return b.textContent.trim();
})()`);
console.log(`点击证据编号: ${chip}`);
await sleep(4500);
console.log(`打开证据抽屉后: ${JSON.stringify(await evaluate(state))}`);

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/nested-drawer.png`, Buffer.from(shot.data, "base64"));

// 关闭证据抽屉（zIndex 更高的那个）
await evaluate(`(() => {
  const drawers = Array.from(document.querySelectorAll('aside')).filter((a) => a.innerText.includes('SHA-256'));
  const b = Array.from(drawers[0]?.querySelectorAll('button') ?? []).find((x) => x.textContent.includes('关闭'));
  if (b) b.click();
  return true;
})()`);
await sleep(3000);
console.log(`关闭证据抽屉后: ${JSON.stringify(await evaluate(state))}`);

// 关闭过程抽屉
await evaluate(`(() => {
  const drawers = Array.from(document.querySelectorAll('aside')).filter((a) => a.innerText.includes('审计时间线'));
  const b = Array.from(drawers[0]?.querySelectorAll('button') ?? []).find((x) => x.textContent.trim() === '关闭');
  if (b) b.click();
  return true;
})()`);
await sleep(3000);
console.log(`关闭全部后: ${JSON.stringify(await evaluate(state))}`);

// 再点一次，确认可点（重新定位，前面的列表可能已重渲染）
await evaluate(`(() => {
  const tabs = Array.from(document.querySelectorAll('button')).filter((b) => b.textContent.trim() === '任务');
  if (tabs[0]) tabs[0].click();
  return true;
})()`);
await sleep(2500);
const again = await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('查看过程'));
  if (!b) return 'no-button';
  b.click();
  return 'clicked';
})()`);
await sleep(4000);
console.log(`再次点击: ${again} -> ${JSON.stringify(await evaluate(state))}`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
