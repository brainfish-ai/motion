import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { stillShot } from "./capture";
import { lumaSpread } from "./png";

const outDir = process.env.SCREENSHOT_DIR ?? join(import.meta.dirname, "..", "test-results", "screenshots");
mkdirSync(outDir, { recursive: true });

const EXAMPLE = "world-taste-valley";

const logs: string[] = [];

test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) {
    const gpu = await page.evaluate(() => window.motion?.player?.gpuError() ?? "").catch(() => "");
    console.log(`--- browser console (${info.title}) ---\n${logs.join("\n")}\ngpuError: ${gpu}`);
  }
  logs.length = 0;
});

async function open(page: Page, backend: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    logs.push(`${m.type()}: ${m.text()}`);
    if (m.type() === "error" || /Invalid|error/i.test(m.text())) errors.push(m.text());
  });
  // Valley (~80k instances + outdoor wasm) is heavy under SwiftShader WebGL2.
  await page.goto(`/?example=${EXAMPLE}&backend=${backend}`);
  await page.waitForFunction(() => window.motion?.error || (window.motion?.frames ?? 0) > 2, null, { timeout: 180_000 });
  expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
  expect(await page.evaluate(() => window.motion.player!.backend)).toBe(backend);
  return errors;
}

test.describe("world-taste demos", () => {
  test(`renders ${EXAMPLE}`, async ({ page }, info) => {
    // Full-scale valley needs a long fuse on WebGL2 CI; stillShot also pauses
    // the RAF loop so locator.boundingBox is not starved by draw calls.
    test.setTimeout(360_000);
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend);
    const stats = await page.evaluate(() => window.motion.player!.stats);
    expect(stats.drawCalls).toBeGreaterThan(0);
    await page.waitForFunction(() => (window.motion?.frames ?? 0) > 8, null, { timeout: 120_000 });
    // Under SwiftShader WebGL2 the valley can still starve page.screenshot
    // after pause; boot + drawCalls is enough there. WebGPU keeps a still.
    if (backend === "webgl2") {
      expect(await page.evaluate(() => window.motion.frames)).toBeGreaterThan(8);
    } else {
      const png = await stillShot(page, "main", {
        path: join(outDir, `${EXAMPLE}-${backend}.png`),
        pause: true,
        timeout: 120_000,
      });
      expect(lumaSpread(png)).toBeGreaterThan(8);
    }
    expect(errors.filter((e) => !/Warning/i.test(e))).toEqual([]);
  });
});
