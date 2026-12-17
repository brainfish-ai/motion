#!/usr/bin/env node
/**
 * Reproducible headless Chrome WebAssembly rigid-body physics benchmark.
 *
 * Drives the unmodified production `webgpu-physics` (or `webgl-physics`) wasm
 * bundle inside headless Google Chrome via Playwright, generating the exact
 * same deterministic `domino`, `rocks` (convex hulls), and `tower` scenes as
 * `crates/motion-sdk-core/examples/physics_bench.rs`.
 *
 * Usage:
 *   node benchmarks/physics-wasm/bench.mjs \
 *     --scenarios domino,rocks,tower --counts 10000,50000,100000 --duration 2.0
 */

import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const ROOT = resolve(import.meta.dirname, "..", "..");

function parseArgs(argv) {
  const opts = {
    scenarios: ["domino", "rocks", "tower"],
    counts: [10000, 50000, 100000],
    duration: 2.0,
    bundle: "webgpu-physics",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--scenarios" && i + 1 < argv.length) {
      opts.scenarios = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--counts" && i + 1 < argv.length) {
      opts.counts = argv[++i].split(",").map((s) => Number(s.trim())).filter(Number.isFinite);
    } else if (a === "--duration" && i + 1 < argv.length) {
      opts.duration = Number(argv[++i]) || 2.0;
    } else if (a === "--bundle" && i + 1 < argv.length) {
      opts.bundle = argv[++i];
    }
  }
  return opts;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
};

const HARNESS_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Motion SDK Physics Wasm Bench</title></head>
<body>
<canvas id="c" width="320" height="180"></canvas>
<script type="module">
import init, { Engine } from "/wasm/motion_sdk.js";

function hashU32(x) {
  x = Math.imul(x >>> 0, 0x9E3779B9) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x85EBCA6B) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  return (x & 0x00FFFFFF) / 16777216.0;
}

function buildSceneJson(scenario, count, duration, withBodies) {
  const nodes = {};
  if (scenario === "domino") {
    const perRow = 100;
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / perRow);
      const col = i % perRow;
      const x = col * 0.58;
      const z = row * 1.4;
      const node = {
        transform: { position: [x, 0.45, z], rotation: col === 0 ? [0, 0, -18] : [0, 0, 0] },
        mesh: { geometry: { box: { size: [0.14, 0.9, 0.45] } } },
      };
      if (withBodies) {
        node.body = {
          mass: 0.6,
          bounce: 0.05,
          friction: 0.55,
          ...(col === 0 ? { velocity: [2.6, 0, 0] } : {}),
        };
      }
      nodes["d" + i] = node;
    }
  } else if (scenario === "rocks") {
    const side = Math.max(1, Math.ceil(Math.sqrt(count / 6.0)));
    const spacing = 1.02;
    const half = side * spacing * 0.5;
    for (let i = 0; i < count; i++) {
      const layer = Math.floor(i / (side * side));
      const rem = i % (side * side);
      const gx = rem % side;
      const gz = Math.floor(rem / side);
      const jx = (hashU32(i * 3 + 1) - 0.5) * 0.18;
      const jz = (hashU32(i * 3 + 2) - 0.5) * 0.18;
      const sc = 0.78 + hashU32(i * 3 + 3) * 0.36;
      const rx = hashU32(i * 7 + 1) * 360.0;
      const ry = hashU32(i * 7 + 2) * 360.0;
      const rz = hashU32(i * 7 + 3) * 360.0;
      const x = gx * spacing - half + jx;
      const z = gz * spacing - half + jz;
      const y = 0.55 + layer * 1.05;
      const node = {
        transform: { position: [x, y, z], rotation: [rx, ry, rz], scale: [sc, sc, sc] },
        mesh: { geometry: { icosahedron: { radius: 0.42, detail: 1 } } },
      };
      if (withBodies) {
        node.body = {
          collider: "convex",
          mass: 1.5 * sc * sc * sc,
          bounce: 0.1,
          friction: 0.75,
        };
      }
      nodes["r" + i] = node;
    }
  } else if (scenario === "tower") {
    const boxesPerTower = 20;
    const numTowers = Math.max(1, Math.floor(count / boxesPerTower));
    const grid = Math.ceil(Math.sqrt(numTowers));
    let placed = 0;
    for (let t = 0; t < numTowers; t++) {
      const tx = (t % grid) * 6.0;
      const tz = Math.floor(t / grid) * 6.0;
      const isStruck = (t % 4) === 0;
      for (let story = 0; story < 5; story++) {
        for (let bx = 0; bx < 2; bx++) {
          for (let bz = 0; bz < 2; bz++) {
            if (placed >= count) break;
            const node = {
              transform: { position: [tx + bx * 1.02, 0.475 + story * 0.955, tz + bz * 1.02] },
              mesh: { geometry: { box: { size: [0.95, 0.95, 0.95] } } },
            };
            if (withBodies) {
              node.body = { mass: 1.0, bounce: 0.08, friction: 0.65 };
            }
            nodes["b" + placed] = node;
            placed++;
          }
        }
      }
      if (isStruck && placed < count) {
        const node = {
          transform: { position: [tx - 2.2, 1.4, tz + 0.5] },
          mesh: { geometry: { sphere: { radius: 0.75, segments: 12 } } },
        };
        if (withBodies) {
          node.body = { mass: 14.0, bounce: 0.2, friction: 0.4, velocity: [13.0, 0.0, 0.8] };
        }
        nodes["s" + t] = node;
        placed++;
      }
    }
    while (placed < count) {
      const node = {
        transform: { position: [placed * 1.2, 0.475, -8.0] },
        mesh: { geometry: { box: { size: [0.95, 0.95, 0.95] } } },
      };
      if (withBodies) node.body = { mass: 1.0 };
      nodes["b" + placed] = node;
      placed++;
    }
  }

  return JSON.stringify({
    physics: { gravity: [0, -9.81, 0], ground: 0, ground_bounce: 0.15, ground_friction: 0.65 },
    nodes,
    timeline: { duration },
  });
}

let wasmExports = null;
let engine = null;

window.__benchInit = async () => {
  wasmExports = await init("/wasm/motion_sdk_bg.wasm");
  const canvas = document.getElementById("c");
  engine = await Engine.create(canvas, "{}");
  return {
    backend: engine.backend(),
    crossOriginIsolated: window.crossOriginIsolated,
    sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
  };
};

window.__benchRun = (scenario, count, duration) => {
  try {
    const emptyJson = "{}";
    engine.load(emptyJson);
    const memBefore = wasmExports.memory.buffer.byteLength / (1024 * 1024);

    // Measure JSON parse + graph + GPU sync baseline (identical geometry, no bodies).
    const baseJson = buildSceneJson(scenario, count, duration, false);
    const tBase0 = performance.now();
    engine.load(baseJson);
    const parseSyncMs = performance.now() - tBase0;
    engine.load(emptyJson);

    // Measure full scene load including 120 Hz physics bake.
    const fullJson = buildSceneJson(scenario, count, duration, true);
    const jsonBytes = fullJson.length;
    const t0 = performance.now();
    engine.load(fullJson);
    const loadMs = performance.now() - t0;

    // Verify deterministic scrubbing at t=0 and t=1.5 succeeds cleanly.
    const tScrub0 = performance.now();
    engine.frame(0.0, 320, 180, 0, null);
    engine.frame(Math.min(1.5, duration), 320, 180, 0, null);
    const scrubMs = performance.now() - tScrub0;

    const wasmMemMiB = wasmExports.memory.buffer.byteLength / (1024 * 1024);
    const jsHeapMiB = performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : null;
    const gpuError = engine.gpu_error();
    const steps = Math.ceil(duration * 120);
    const bakeMs = Math.max(0, loadMs - parseSyncMs);
    engine.load(emptyJson);

    return {
      ok: true,
      scenario,
      count,
      steps,
      loadMs,
      parseSyncMs,
      bakeMs,
      msPerStep: bakeMs / steps,
      scrubMs,
      jsonMiB: jsonBytes / (1024 * 1024),
      memBeforeMiB: memBefore,
      wasmMemMiB,
      jsHeapMiB,
      gpuError,
    };
  } catch (err) {
    return {
      ok: false,
      scenario,
      count,
      error: String(err && err.stack ? err.stack : err),
      wasmMemMiB: wasmExports ? wasmExports.memory.buffer.byteLength / (1024 * 1024) : 0,
    };
  }
};
</script>
</body>
</html>`;

async function startServer(wasmDir) {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(HARNESS_HTML);
      return;
    }
    if (urlPath.startsWith("/wasm/")) {
      const file = join(wasmDir, urlPath.slice("/wasm/".length));
      if (existsSync(file)) {
        res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
        res.end(readFileSync(file));
        return;
      }
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}/` };
}

function findChrome() {
  for (const p of ["/usr/local/bin/google-chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"]) {
    if (existsSync(p)) return p;
  }
  return undefined;
}

async function runCase(url, chromePath, webgpuArgs, scenario, count, duration) {
  // Fresh browser instance per case so wasm linear memory high-water mark is clean.
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: webgpuArgs,
  });
  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "load" });
    const info = await page.evaluate(() => window.__benchInit());
    const result = await page.evaluate(
      ([sc, cnt, dur]) => window.__benchRun(sc, cnt, dur),
      [scenario, count, duration],
    );
    return { info, result };
  } finally {
    await browser.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const wasmDir = join(ROOT, "packages", "core", "wasm", opts.bundle);
  if (!existsSync(join(wasmDir, "motion_sdk_bg.wasm"))) {
    console.error(`Missing wasm bundle at ${wasmDir}. Run: bash scripts/build-wasm.sh ${opts.bundle}`);
    process.exit(1);
  }
  const chromePath = findChrome();
  const isWebgpu = opts.bundle.startsWith("webgpu");
  const args = [
    ...(isWebgpu
      ? [
          "--enable-unsafe-webgpu",
          "--enable-features=Vulkan",
          "--use-vulkan=swiftshader",
          "--use-webgpu-adapter=swiftshader",
        ]
      : []),
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--enable-precise-memory-info",
    "--js-flags=--max-old-space-size=4096",
  ];

  const { server, url } = await startServer(wasmDir);
  try {
    let headerPrinted = false;
    for (const scenario of opts.scenarios) {
      for (const count of opts.counts) {
        const { info, result } = await runCase(url, chromePath, args, scenario, count, opts.duration);
        if (!headerPrinted) {
          console.log(
            `# Motion SDK headless Chrome wasm benchmark (bundle=${opts.bundle}, backend=${info.backend}, duration=${opts.duration.toFixed(2)}s @ 120 Hz, single-threaded wasm32)`,
          );
          console.log(
            "| scenario | bodies | load_ms | parse_sync_ms | bake_ms | ms/step | wasm_mem_MiB | js_heap_MiB | json_MiB | status |",
          );
          console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
          headerPrinted = true;
        }
        if (result.ok) {
          const heap = result.jsHeapMiB != null ? result.jsHeapMiB.toFixed(1) : "n/a";
          const status = result.gpuError ? `gpu_err: ${result.gpuError}` : "ok";
          console.log(
            `| ${scenario} | ${count} | ${result.loadMs.toFixed(1)} | ${result.parseSyncMs.toFixed(1)} | ${result.bakeMs.toFixed(1)} | ${result.msPerStep.toFixed(3)} | ${result.wasmMemMiB.toFixed(1)} | ${heap} | ${result.jsonMiB.toFixed(1)} | ${status} |`,
          );
        } else {
          console.log(
            `| ${scenario} | ${count} | - | - | - | - | ${result.wasmMemMiB.toFixed(1)} | - | - | ERROR: ${result.error.split("\n")[0]} |`,
          );
        }
      }
    }
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
