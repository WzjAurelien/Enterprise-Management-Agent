/**
 * 复现：通过点击顶部导航切换页面，检查每页渲染内容与报错。
 * 诊断用：--nav=click 走点击，--nav=hash 直接改 hash。
 * 用法：node scripts/cdp-nav.mjs <cdpBase> [click|hash]
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const mode = process.argv[3] ?? "click";

const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
const consoleErrors = [];
const exceptions = [];

ws.addEventListener("message", (event) => {
  const m = JSON.parse(event.data);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
    consoleErrors.push(
      (m.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 200),
    );
  }
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails;
    exceptions.push((d.exception?.description ?? d.text ?? "").slice(0, 300));
  }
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

const pageState = `(() => {
  const main = document.querySelector('main');
  const outlet = main ? main.firstElementChild : null;
  const motionDiv = outlet ? outlet.firstElementChild : null;
  const cs = motionDiv ? getComputedStyle(motionDiv) : null;
  const r = motionDiv ? motionDiv.getBoundingClientRect() : null;
  return {
    hash: location.hash,
    mainTextLen: main ? main.innerText.trim().length : -1,
    motionOpacity: cs ? cs.opacity : null,
    motionDisplay: cs ? cs.display : null,
    motionHeight: r ? Math.round(r.height) : null,
    head: main ? main.innerText.replace(/\\s+/g, ' ').trim().slice(0, 40) : null,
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
console.log(`初始: ${JSON.stringify(await evaluate(pageState))}`);

const pages = ["经营助手", "巡查", "系统能力", "经营看板"];
for (const label of pages) {
  if (mode === "click") {
    const ok = await evaluate(`(() => {
      const link = Array.from(document.querySelectorAll('header a')).find((a) => a.textContent.trim() === ${JSON.stringify(label)});
      if (!link) return 'not-found';
      link.click();
      return 'clicked';
    })()`);
    process.stdout.write(`点击「${label}」(${ok}) `);
  } else {
    const hash = { 经营看板: "#/", 经营助手: "#/assistant", 巡查: "#/monitoring", 系统能力: "#/capabilities" }[label];
    await evaluate(`location.hash = ${JSON.stringify(hash)}`);
    process.stdout.write(`hash->${hash} `);
  }
  await sleep(4000);
  console.log(`=> ${JSON.stringify(await evaluate(pageState))}`);
}

console.log(`\n控制台错误 (${consoleErrors.length}):`);
consoleErrors.slice(0, 6).forEach((e) => console.log(`  - ${e}`));
console.log(`未捕获异常 (${exceptions.length}):`);
exceptions.slice(0, 4).forEach((e) => console.log(`  - ${e}`));

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
