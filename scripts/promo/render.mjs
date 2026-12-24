// Renders the promo project through Motion Studio's own WebGL2 WASM viewport harness,
// encodes H.264 MP4 with optional synthesized audio, and extracts keyframe PNGs.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BASE_URL, ensureServer, launchForRendering } from "../lib/app.mjs";

const projectDir = resolve(process.argv[2] ?? "/tmp/motion-studio-svg2d-promo");
const artifactsDir = "/opt/cursor/artifacts";
const audioPath = process.argv[3] ? resolve(process.argv[3]) : null;
const width = 1280;
const height = 720;

const doc = JSON.parse(await readFile(join(projectDir, "scene/scene.json"), "utf8"));
const fps = doc.timeline.fps;
const totalFrames = doc.timeline.frames;

await mkdir(artifactsDir, { recursive: true });
const framesDir = await mkdtemp(join(tmpdir(), "motion-promo-frames-"));

const KEYFRAMES = [
  ["beat1_hook.png", 4.6],
  ["beat2_drawon.png", 8.6],
  ["beat2_filled.png", 10.9],
  ["beat3_cards.png", 13.1],
  ["beat3_leaf.png", 15.1],
  ["beat3_cube.png", 17.1],
  ["beat3_wave.png", 19.1],
  ["beat4_ui.png", 25.4],
  ["beat5_wipe.png", 30.8],
  ["beat6_metrics.png", 37.2],
  ["beat6_zoom.png", 43.4],
  ["beat7_grid.png", 44.8],
  ["beat8_endcard.png", 47.0],
].map(([name, sec]) => [name, Math.min(totalFrames - 1, Math.round(sec * fps))]);

const stop = await ensureServer();
const browser = await launchForRendering();
const context = await browser.newContext({ viewport: { width, height } });
const page = await context.newPage();
const pageErrors = [];
const fontErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => {
  const text = m.text();
  if (/InvalidFont|could not load font/i.test(text)) fontErrors.push(text);
  if (m.type() === "error") pageErrors.push(text);
});

try {
  await page.goto(`${BASE_URL}/?harness=render`);
  await page.waitForFunction(() => window.motionHarness);
  const opened = await page.evaluate((o) => window.motionHarness.open(o), {
    document: doc,
    assets: {},
    width,
    height,
  });
  console.log(`opened on ${opened.adapter}, missing assets: ${opened.missing.length}`);
  if (opened.missing.length) throw new Error(`missing assets: ${opened.missing.join(", ")}`);

  const started = Date.now();
  const keyMap = new Map();
  for (const [name, idx] of KEYFRAMES) {
    const arr = keyMap.get(idx) ?? [];
    arr.push(name);
    keyMap.set(idx, arr);
  }

  // Warm up font/glyph atlas upload once before capturing frame 0.
  await page.evaluate(() => window.motionHarness.frame(0));

  for (let i = 0; i < totalFrames; i++) {
    const url = await page.evaluate((idx) => window.motionHarness.frame(idx), i);
    const buf = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    const file = join(framesDir, `frame_${String(i).padStart(5, "0")}.png`);
    await writeFile(file, buf);

    const names = keyMap.get(i);
    if (names) {
      for (const name of names) {
        await copyFile(file, join(artifactsDir, name));
      }
    }

    if ((i + 1) % 120 === 0 || i === totalFrames - 1) {
      const elapsed = (Date.now() - started) / 1000;
      const rate = elapsed / (i + 1);
      const eta = rate * (totalFrames - i - 1);
      console.log(`  ${i + 1}/${totalFrames} (${rate.toFixed(2)}s/f, elapsed ${elapsed.toFixed(1)}s, eta ${eta.toFixed(1)}s)`);
    }
  }

  const engineErrors = await page.evaluate(() => window.motionHarness.errors());
  if (engineErrors.length || pageErrors.length || fontErrors.length) {
    console.error("engineErrors:", engineErrors);
    console.error("pageErrors:", pageErrors);
    console.error("fontErrors:", fontErrors);
    throw new Error("Render reported errors");
  }

  const mp4 = join(artifactsDir, "motion-studio-svg2d-promo.mp4");
  const args = ["-y", "-loglevel", "error", "-framerate", String(fps), "-i", join(framesDir, "frame_%05d.png")];
  if (audioPath && existsSync(audioPath)) {
    args.push("-i", audioPath, "-c:a", "aac", "-b:a", "128k", "-shortest");
  }
  args.push(
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "19",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    mp4,
  );
  execFileSync("ffmpeg", args, { stdio: "inherit" });

  const info = await stat(mp4);
  console.log(`wrote ${mp4} (${(info.size / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`keyframes saved: ${KEYFRAMES.map(([n]) => n).join(", ")}`);
} finally {
  await browser.close();
  stop();
  await rm(framesDir, { recursive: true, force: true });
}
