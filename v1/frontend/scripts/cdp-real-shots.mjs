const cdpBase = process.argv[2];
const outDir = process.argv[3];
const target = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 1; const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
const send = (method, params = {}) => { const id = nextId++; ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error("timeout " + method)); } }, 60000); }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
const { writeFileSync } = await import("node:fs");
await send("Runtime.enable"); await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");
for (const [path, name, wait] of [["#/monitoring","real-monitoring",9000],["#/missions","real-missions",9000]]) {
  await send("Page.navigate", { url: `http://127.0.0.1:5173/${path}` });
  await sleep(wait);
  const rect = await evaluate(`JSON.stringify({w: window.innerWidth, h: window.innerHeight, bodyH: document.body.scrollHeight, main: document.querySelector('main') ? document.querySelector('main').getBoundingClientRect().height : 0})`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${outDir}/${name}.png`, Buffer.from(shot.data, "base64"));
  console.log(`${name} viewport=${rect}`);
}
await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close(); process.exit(0);
