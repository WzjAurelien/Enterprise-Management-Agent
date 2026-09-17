/**
 * 验证"过程抽屉"：在看板上点开一个任务，确认抽屉里出现调查过程。
 * 用法：node scripts/cdp-process.mjs <cdpBase> <outDir>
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
  // 故意用 1200px 宽：小于 xl(1280) 断点，右侧过程面板会被隐藏，
  // 用来证明抽屉在任何宽度都能看到调查过程。
  width: 1200,
  height: 1000,
  deviceScaleFactor: 1,
  mobile: false,
});

await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(6000);

const before = await evaluate(`(() => {
  const t = document.body.innerText;
  return { hasDrawer: t.includes('审计时间线'), hasBoard: t.includes('经营看板') };
})()`);
console.log(`点击前: ${JSON.stringify(before)}`);

const clicked = await evaluate(`(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  const target = btns.find((b) => b.textContent.includes('查看过程'));
  if (!target) return 'not-found';
  target.click();
  return target.textContent.replace(/\\s+/g, ' ').trim().slice(0, 40);
})()`);
console.log(`点击: ${clicked}`);
await sleep(6000);

const after = await evaluate(`(() => {
  const t = document.body.innerText;
  const aside = Array.from(document.querySelectorAll('aside')).map((a) => a.innerText).sort((a,b)=>b.length-a.length)[0] || '';
  return {
    drawerTextLength: aside.length,
    hasTabs: ['调查计划','证据发现','候选方案','风险门控','审计时间线'].filter((x) => aside.includes(x)),
    hasPlanStep: aside.includes('计划'),
    hasCoverage: aside.includes('证据覆盖率'),
    hasToolCall: aside.includes('调用工具'),
    snippet: aside.slice(0, 260),
  };
})()`);
console.log(`点击后: ${JSON.stringify(after, null, 2)}`);

const shot = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(`${outDir}/process-drawer.png`, Buffer.from(shot.data, "base64"));
console.log(`截图: ${outDir}/process-drawer.png`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
