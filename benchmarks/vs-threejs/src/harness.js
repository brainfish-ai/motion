// Engine-neutral frame timing. Wraps requestAnimationFrame so every engine's
// per-frame JS (its rAF callbacks) is timed the same way.
const q = new URLSearchParams(location.search);
export const params = Object.fromEntries(q.entries());
const WARM = Number(params.warm ?? 30);
const FRAMES = Number(params.frames ?? 240);
const MAX_MS = Number(params.maxms ?? 12000);

const origRaf = window.requestAnimationFrame.bind(window);
const perFrameJs = new Map(); // rAF timestamp -> summed callback ms
window.requestAnimationFrame = (cb) =>
  origRaf((ts) => {
    const s = performance.now();
    try { cb(ts); } finally { perFrameJs.set(ts, (perFrameJs.get(ts) ?? 0) + performance.now() - s); }
  });

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : NaN; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/** Call once the engine has started its own loop. `stats()` returns { drawCalls, wasmBytes, ... }. */
export function run({ engine, backend, stats, setupMs }) {
  const t0 = performance.now();
  let frame = 0, firstFrame = null, startTs = null, startWall = 0, cdpStart = null;
  const tsList = [], syncList = [];
  // GPU sync: read the frame back through a 1x1 2D canvas so a frame counts only
  // once the GPU has finished it (otherwise uncapped rAF just queues work).
  const probe = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const tick = async (ts) => {
    frame++;
    const s0 = performance.now();
    probe.drawImage(document.querySelector("canvas"), 0, 0, 1, 1);
    probe.getImageData(0, 0, 1, 1);
    const syncMs = performance.now() - s0;
    if (startTs !== null) syncList.push(syncMs);
    if (frame === 2) firstFrame = performance.now(); // 1st frame rendered, next frame began: presented
    if (frame === WARM) {
      startTs = ts; startWall = performance.now();
      cdpStart = window.cdpMetrics ? await window.cdpMetrics() : null;
    }
    if (startTs !== null) tsList.push(ts);
    const measured = tsList.length - 1;
    if (startTs !== null && (measured >= FRAMES || performance.now() - startWall > MAX_MS) && measured >= 10) {
      const endWall = performance.now();
      if (params.shot) {
        const src = document.querySelector("canvas"), oc = new OffscreenCanvas(src.width, src.height);
        oc.getContext("2d").drawImage(src, 0, 0);
        const blob = await oc.convertToBlob({ type: "image/jpeg", quality: 0.85 });
        window.__shot = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
      }
      const cdpEnd = window.cdpMetrics ? await window.cdpMetrics() : null;
      const intervals = [], js = [];
      for (let i = 1; i < tsList.length; i++) intervals.push(tsList[i] - tsList[i - 1]);
      for (let i = 1; i < tsList.length; i++) js.push(perFrameJs.get(tsList[i]) ?? 0);
      const s = stats();
      const mem = performance.memory ? performance.memory.usedJSHeapSize : null;
      const res = {
        engine, backend, params, setupMs, ttffMs: firstFrame, frames: intervals.length,
        frameMs: { median: pct(intervals, 0.5), p95: pct(intervals, 0.95), mean: mean(intervals) },
        fps: 1000 / mean(intervals),
        jsMs: { median: pct(js, 0.5), p95: pct(js, 0.95), mean: mean(js) },
        syncMs: { median: pct(syncList, 0.5), p95: pct(syncList, 0.95) },
        wallMs: endWall - startWall,
        cdp: cdpStart && cdpEnd ? {
          scriptMsPerFrame: ((cdpEnd.ScriptDuration - cdpStart.ScriptDuration) * 1000) / intervals.length,
          taskMsPerFrame: ((cdpEnd.TaskDuration - cdpStart.TaskDuration) * 1000) / intervals.length,
        } : null,
        jsHeapBytes: mem, ...s,
      };
      window.__result = res;
      return;
    }
    origRaf(tick); // not wrapped: harness time is not engine time
  };
  origRaf(tick);
}
export function fail(e) { window.__result = { error: String(e && e.stack || e) }; }
