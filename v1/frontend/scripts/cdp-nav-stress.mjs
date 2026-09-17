/**
 * 压力复现：快速连续切换顶部导航，检查是否出现空白页。
 * 用法：node scripts/cdp-nav-stress.mjs <cdpBase> [轮数]
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const rounds = Number(process.argv[3] ?? 3);

const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const m = JSON.parse(event.data);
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
  const main = document.querySelector('main');
  const wrap = main ? main.firstElementChild : null;
  const inner = wrap ? wrap.firstElementChild : null;
  const cs = inner ? getComputedStyle(inner) : null;
  return {
    len: main ? main.innerText.trim().length : -1,
    opacity: cs ? cs.opacity : null,
    wrapChildren: wrap ? wrap.children.length : -1,
    head: main ? main.innerText.replace(/\\s+/g, ' ').trim().slice(0, 26) : null,
  };
})()`;

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(7000);

const targets = ["经营助手", "巡查", "系统能力", "经营看板"];
let blanks = 0;
for (let round = 1; round <= rounds; round += 1) {
  for (const label of targets) {
    await evaluate(`(() => {
      const a = Array.from(document.querySelectorAll('header a')).find((x) => x.textContent.trim() === ${JSON.stringify(label)});
      if (a) a.click();
      return true;
    })()`);
    // 故意只等很短，模拟"快速点击"
    await sleep(120);
    const s = await evaluate(state);
    const blank = s.len <= 2;
    if (blank) blanks += 1;
    console.log(
      `轮${round} → ${label.padEnd(5)} len=${String(s.len).padStart(5)} opacity=${s.opacity} children=${s.wrapChildren} ${blank ? "★ 空白" : ""}`,
    );
  }
}
console.log(`\n快速切换共 ${rounds * targets.length} 次，出现空白 ${blanks} 次`);

// 稳定后是否恢复
await sleep(4000);
console.log(`静置 4 秒后: ${JSON.stringify(await evaluate(state))}`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
