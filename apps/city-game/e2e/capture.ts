/**
 * Record a gameplay capture: scripted input, one simulation step batch per
 * frame, a screenshot per frame, then ffmpeg. Frame pacing is exact however
 * slow the GPU is (software rendering in CI and on servers).
 *
 *   npm run build -w @motion-sdk/city-game && npm run preview -w @motion-sdk/city-game &
 *   node apps/city-game/e2e/capture.ts --route m1 --seconds 18 --out /tmp/m1
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";

const { values } = parseArgs({
  options: {
    route: { type: "string", default: "m1" },
    seconds: { type: "string", default: "18" },
    fps: { type: "string", default: "30" },
    out: { type: "string", default: "capture" },
    url: { type: "string", default: "http://localhost:4174" },
    width: { type: "string", default: "1280" },
    height: { type: "string", default: "720" },
    shot: { type: "string", default: "0.5" },
  },
});

const fps = Number(values.fps);
const frames = Math.round(Number(values.seconds) * fps);
const ticks = Math.round(60 / fps);
const out = values.out!;
const dir = join(out, "frames");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const browser = await chromium.launch({
  args: [
    "--enable-unsafe-webgpu",
    "--enable-features=Vulkan",
    "--use-vulkan=swiftshader",
    "--use-webgpu-adapter=swiftshader",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
  ],
});
const page = await browser.newPage({ viewport: { width: Number(values.width), height: Number(values.height) } });
page.on("console", (m) => m.type() === "error" && console.error("browser:", m.text()));
await page.goto(`${values.url}/?capture&backend=webgpu`);
await page.waitForFunction(() => window.game?.error || window.game?.ready, null, { timeout: 120_000 });
const err = await page.evaluate(() => window.game.error);
if (err) throw new Error(err);
await page.evaluate((r) => window.game.play(r), values.route!);
await page.evaluate(() => window.game.advance(0));
const started = Date.now();
for (let f = 0; f < frames; f++) {
  await page.evaluate((n) => window.game.advance(n), ticks);
  await page.screenshot({ path: join(dir, `${String(f).padStart(5, "0")}.png`) });
  if (f % 60 === 0) {
    const s = await page.evaluate(() => window.game.state());
    console.log(`frame ${f}/${frames} ${((Date.now() - started) / 1000).toFixed(0)}s`, JSON.stringify(s));
  }
}
await browser.close();
const mp4 = join(out, `${values.route}.mp4`);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(fps), "-i", join(dir, "%05d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-movflags", "+faststart", mp4]);
const shotFrame = Math.min(frames - 1, Math.round(frames * Number(values.shot)));
execFileSync("cp", [join(dir, `${String(shotFrame).padStart(5, "0")}.png`), join(out, `${values.route}.png`)]);
console.log(`wrote ${mp4}`);
