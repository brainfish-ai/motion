// Records a project folder to H.264 MP4 with the app's own 3D renderer in headless Chromium.
//
//   node scripts/record-scene.mjs <project dir> [--out <dir>] [--size 1280x720] [--fps 24]
//     [--from <frame>] [--to <frame>]
//
// Writes <name>.mp4, poster.png and check-first/middle/last.png into the output folder.
// Needs ffmpeg; set CHROME_PATH to use a particular Chrome.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BASE_URL, ensureServer, launchForRendering, ROOT } from "./lib/app.mjs";

const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml" };

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(
    entries.map((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : [])),
  );
  return files.flat();
}

/** The scene document and every image under assets/, as data URLs. */
export async function loadProject(dir) {
  const project = JSON.parse(await readFile(join(dir, "project.motion.json"), "utf8"));
  const document = JSON.parse(await readFile(join(dir, "scene/scene.json"), "utf8"));
  document.scripts = await Promise.all(
    project.scripts.map(async (name) => ({ name, source: await readFile(join(dir, "scene", name), "utf8") })),
  );
  const assets = {};
  for (const file of await walk(join(dir, "assets"))) {
    const mime = MIME[extname(file).toLowerCase()];
    if (mime) assets[relative(dir, file).split("\\").join("/")] = `data:${mime};base64,${(await readFile(file)).toString("base64")}`;
  }
  // Sample projects reference images that ship with the app instead of living in the folder.
  for (const path of [document.render_asset, ...document.materials.flatMap((m) => Object.values(m.textures ?? {}))]) {
    const bundled = path && join(ROOT, "public", path);
    if (path && !assets[path] && existsSync(bundled)) {
      assets[path] = `data:${MIME[extname(path).toLowerCase()]};base64,${(await readFile(bundled)).toString("base64")}`;
    }
  }
  return { name: project.name, document, assets };
}

/** Mean and spread of a frame's luminance, to catch blank or broken output. */
const measure = (page, url) =>
  page.evaluate(async (src) => {
    const image = await createImageBitmap(await (await fetch(src)).blob());
    const canvas = new OffscreenCanvas(64, 36);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, 64, 36);
    const data = ctx.getImageData(0, 0, 64, 36).data;
    const lum = [];
    for (let i = 0; i < data.length; i += 4) lum.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
    const mean = lum.reduce((a, b) => a + b) / lum.length;
    return { mean, spread: Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length) };
  }, url);

export async function record(dir, options = {}) {
  const { width = 1280, height = 720 } = options;
  if (spawnSync("ffmpeg", ["-version"]).status !== 0) throw new Error("ffmpeg is not installed");
  const { name, document, assets } = await loadProject(dir);
  const timeline = document.timeline;
  const fps = options.fps ?? timeline.fps;
  const first = options.from ?? 0;
  const last = options.to ?? Math.max(first, Math.round((timeline.frames * fps) / timeline.fps) - 1);
  const count = last - first + 1;
  const out = resolve(options.out ?? `${ROOT}artifacts/record`);
  await mkdir(out, { recursive: true });
  const frames = await mkdtemp(join(tmpdir(), "motion-record-"));

  const stop = await ensureServer();
  const browser = await launchForRendering();
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await page.goto(`${BASE_URL}/?harness=render`);
    await page.waitForFunction(() => window.motionHarness);
    const opened = await page.evaluate((o) => window.motionHarness.open(o), { document, assets, width, height });
    if (opened.missing.length) throw new Error(`missing assets: ${opened.missing.join(", ")}`);
    console.log(`${name}: ${count} frames at ${width}×${height}, ${fps} fps on ${opened.adapter}`);
    const checks = [["first", 0], ["middle", Math.floor((count - 1) / 2)], ["last", count - 1]];
    const stats = {};
    const started = Date.now();
    for (let i = 0; i < count; i++) {
      // Export frames fall between timeline frames when the rates differ.
      const url = await page.evaluate((f) => window.motionHarness.frame(f), ((first + i) * timeline.fps) / fps);
      const file = join(frames, `frame_${String(i).padStart(5, "0")}.png`);
      await writeFile(file, Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
      for (const [label, at] of checks) {
        if (at !== i) continue;
        stats[label] = await measure(page, url);
        await copyFile(file, join(out, `check-${label}.png`));
      }
      if ((i + 1) % 12 === 0 || i === count - 1) {
        console.log(`  ${i + 1}/${count} (${((Date.now() - started) / (i + 1) / 1000).toFixed(2)} s/frame)`);
      }
    }
    const engine = await page.evaluate(() => window.motionHarness.errors());
    if (engine.length || errors.length) throw new Error(`render errors: ${[...engine, ...errors].join("; ")}`);
    for (const [label, { mean, spread }] of Object.entries(stats)) {
      console.log(`  ${label} frame: mean ${mean.toFixed(1)}, spread ${spread.toFixed(1)}`);
      if (mean < 6 || spread < 4) throw new Error(`the ${label} frame looks blank`);
    }
    await copyFile(join(out, "check-middle.png"), join(out, "poster.png"));
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "scene";
    const video = join(out, `${slug}.mp4`);
    execFileSync(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-framerate", String(fps), "-i", join(frames, "frame_%05d.png"),
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", video],
      { stdio: "inherit" },
    );
    console.log(`wrote ${video}`);
    return { video, out, stats };
  } finally {
    await browser.close();
    stop();
    await rm(frames, { recursive: true, force: true });
  }
}

function parse(argv) {
  const [dir, ...rest] = argv;
  if (!dir || dir.startsWith("--")) {
    throw new Error("usage: node scripts/record-scene.mjs <project dir> [--out dir] [--size WxH] [--fps n] [--from f] [--to f]");
  }
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const [flag, value] = [rest[i], rest[i + 1]];
    if (flag === "--out") options.out = value;
    else if (flag === "--size") [options.width, options.height] = value.split("x").map(Number);
    else if (flag === "--fps") options.fps = Number(value);
    else if (flag === "--from") options.from = Number(value);
    else if (flag === "--to") options.to = Number(value);
    else throw new Error(`unknown option ${flag}`);
  }
  return { dir: resolve(dir), options };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { dir, options } = parse(process.argv.slice(2));
  await record(dir, options);
}
