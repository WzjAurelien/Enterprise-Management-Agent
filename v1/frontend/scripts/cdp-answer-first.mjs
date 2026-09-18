/**
 * 验证：助手页第一眼看到的是"回答"而不是写死的标题。
 * 用真实鼠标点开最新任务，抓取落地区域的前几行文本。
 * 用法：node scripts/cdp-answer-first.mjs <cdpBase> <outDir>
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
    }, 90000);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ev(x) {
  const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await ev("localStorage.setItem('maixu.channel.manual','real')");

// 打开最新那个任务
const missionNo = process.argv[4];
await send("Page.navigate", { url: `http://127.0.0.1:5173/#/assistant?mission=${missionNo}` });
await sleep(9000);

const probe = await ev(`(() => {
  const main = document.querySelector('main');
  const text = (main ? main.innerText : '').split('\\n').map((s) => s.trim()).filter(Boolean);
  // 找出渲染后第一个 h1/h2 与第一个可见段落
  const h = Array.from(document.querySelectorAll('main h1, main h2')).map((e) => e.innerText.trim()).filter(Boolean);
  return {
    firstLines: text.slice(0, 8),
    headings: h.slice(0, 4),
    mentionsOldHeading: text.some((l) => l.includes('经营问题需要优先关注')),
  };
})()`);
console.log(JSON.stringify(probe, null, 2));

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/answer-first.png`, Buffer.from(shot.data, "base64"));
console.log(`截图: ${outDir}/answer-first.png`);
await ev("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
