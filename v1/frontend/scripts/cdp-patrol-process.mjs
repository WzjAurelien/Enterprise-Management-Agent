/**
 * 验证：巡查运行历史里点一行，能否打开那次巡查的调查过程。
 * 用法：node scripts/cdp-patrol-process.mjs <cdpBase> <outDir>
 */
import { writeFileSync } from "node:fs";

const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const outDir = process.argv[3] ?? ".";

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
  height: 1100,
  deviceScaleFactor: 1,
  mobile: false,
});

await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/monitoring" });
await sleep(7000);

const rows = await evaluate(
  `document.querySelectorAll('tbody tr').length`,
);
console.log(`巡查运行记录行数: ${rows}`);

const clicked = await evaluate(`(() => {
  const rows = Array.from(document.querySelectorAll('tbody tr'));
  const target = rows.find((r) => r.innerText.includes('查看过程'));
  if (!target) return 'no-row-with-process';
  target.click();
  return target.innerText.replace(/\\s+/g, ' ').trim().slice(0, 60);
})()`);
console.log(`点击的行: ${clicked}`);
await sleep(6000);

const drawer = await evaluate(`(() => {
  const aside = Array.from(document.querySelectorAll('aside')).map((a) => a.innerText).sort((a,b)=>b.length-a.length)[0] || '';
  return {
    length: aside.length,
    tabs: ['调查计划','证据发现','候选方案','风险门控','审计时间线'].filter((x) => aside.includes(x)),
    hasMissionNo: /MSN-\\d{8}-[0-9A-F]+/.test(aside),
    hasCoverage: aside.includes('证据覆盖率'),
    head: aside.slice(0, 150).replace(/\\n+/g, ' | '),
  };
})()`);
console.log(`抽屉: ${JSON.stringify(drawer, null, 2)}`);

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/patrol-process.png`, Buffer.from(shot.data, "base64"));
console.log(`截图: ${outDir}/patrol-process.png`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
