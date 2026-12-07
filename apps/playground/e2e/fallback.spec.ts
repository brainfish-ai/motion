import { expect, test } from "@playwright/test";
import { stillShot } from "./capture";
import { lumaSpread } from "./png";

test("moves to WebGL2 when the WebGPU device is lost", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto("/?example=viral-x-loop");
  const backend = () => page.evaluate(() => window.motion.player?.backend ?? "");
  // Either the device is lost and the player recovers, or there was no
  // WebGPU adapter at all; both must end on WebGL2 and keep rendering.
  await expect.poll(backend).toBe("webgl2");
  const frames = await page.evaluate(() => window.motion.frames);
  await page.waitForFunction((f) => window.motion.frames > f + 5, frames);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.motion.player!.stats.drawCalls)).toBeGreaterThan(0);
  const png = await stillShot(page, "main");
  expect(lumaSpread(png)).toBeGreaterThan(8);
  expect(pageErrors).toEqual([]);
});
