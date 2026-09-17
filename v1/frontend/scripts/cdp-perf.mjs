/**
 * 运行时性能审计：加载耗时、长任务、内存、DOM 规模、滚动帧率。
 * 用法：node scripts/cdp-perf.mjs <cdpBase> [宽度]
 */
const cdpBase = process.argv[2] ?? "http://127.0.0.1:9222";
const width = Number(process.argv[3] ?? 1440);

const created = await (await fetch(`${cdpBase}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(created.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
const longTasks = [];

ws.addEventListener("message", (event) => {
  const m = JSON.parse(event.data);
  if (m.method === "Performance.longTaskTiming" || m.method === "Page.longTaskTiming") {
    longTasks.push(m.params);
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
    }, 90_000);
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
  width,
  height: 900,
  deviceScaleFactor: 1,
  mobile: width < 1000,
});

// 1) 首屏加载
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(2500);
await evaluate("localStorage.setItem('maixu.channel.manual','real')");

const navStart = Date.now();
await send("Page.navigate", { url: "http://127.0.0.1:5173/#/" });
await sleep(3000);
const timing = await evaluate(`(() => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const res = performance.getEntriesByType('resource');
  const js = res.filter((r) => r.name.endsWith('.js') || r.name.includes('.tsx'));
  const css = res.filter((r) => r.name.includes('.css'));
  const sum = (arr) => Math.round(arr.reduce((s, r) => s + (r.transferSize || r.decodedBodySize || 0), 0) / 1024);
  return {
    domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
    loadEvent: Math.round(nav.loadEventEnd || 0),
    jsFiles: js.length,
    jsKB: sum(js),
    cssKB: sum(css),
    memMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
  };
})()`);
console.log(`首屏: ${JSON.stringify(timing)}  (从导航到可交互约 ${Date.now() - navStart} ms)`);

// 2) DOM 规模与节点数
const dom = await evaluate(`(() => ({
  totalNodes: document.getElementsByTagName('*').length,
  buttons: document.querySelectorAll('button').length,
  motionEls: document.querySelectorAll('[style*="transform"], [style*="opacity"]').length,
}))()`);
console.log(`DOM: ${JSON.stringify(dom)}`);

// 3) 滚动帧率（看板最长，最能暴露掉帧）
const fps = await evaluate(`(async () => {
  const frames = [];
  let last = performance.now();
  let running = true;
  const tick = (now) => {
    frames.push(now - last);
    last = now;
    if (running) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // 连续滚动 1.5 秒
  const start = performance.now();
  while (performance.now() - start < 1500) {
    window.scrollBy(0, 40);
    await new Promise((r) => setTimeout(r, 16));
  }
  running = false;
  const deltas = frames.slice(3).filter((d) => d > 0);
  const sorted = [...deltas].sort((a, b) => a - b);
  const avg = deltas.reduce((s, d) => s + d, 0) / Math.max(deltas.length, 1);
  return {
    samples: deltas.length,
    avgFrameMs: Math.round(avg * 10) / 10,
    p95FrameMs: Math.round((sorted[Math.floor(sorted.length * 0.95)] || 0) * 10) / 10,
    worstFrameMs: Math.round((sorted[sorted.length - 1] || 0) * 10) / 10,
    estimatedFps: Math.round(1000 / Math.max(avg, 0.01)),
  };
})()`);
console.log(`滚动 1.5 秒: ${JSON.stringify(fps)}`);

// 4) 内存（长时间停留后的 JS 堆）
console.log(`JS 堆: ${await evaluate("performance.memory ? Math.round(performance.memory.usedJSHeapSize/1048576) + ' MB' : 'n/a'")}`);

await evaluate("localStorage.removeItem('maixu.channel.manual')");
ws.close();
process.exit(0);
