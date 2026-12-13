import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { stillShot } from "./capture";
import { lumaSpread } from "./png";

const outDir = process.env.SCREENSHOT_DIR ?? join(import.meta.dirname, "..", "test-results", "screenshots");
mkdirSync(outDir, { recursive: true });

const DEMOS = ["world-taste-valley", "world-taste-meadow"] as const;

const logs: string[] = [];

test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) {
    const gpu = await page.evaluate(() => window.motion?.player?.gpuError() ?? "").catch(() => "");
    console.log(`--- browser console (${info.title}) ---\n${logs.join("\n")}\ngpuError: ${gpu}`);
  }
  logs.length = 0;
});

async function open(page: Page, backend: string, example: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    logs.push(`${m.type()}: ${m.text()}`);
    if (m.type() === "error" || /Invalid|error/i.test(m.text())) errors.push(m.text());
  });
  await page.goto(`/?example=${example}&backend=${backend}`);
  await page.waitForFunction(() => window.motion?.error || (window.motion?.frames ?? 0) > 2, null, { timeout: 90_000 });
  expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
  expect(await page.evaluate(() => window.motion.player!.backend)).toBe(backend);
  return errors;
}

test.describe("world-taste demos", () => {
  for (const example of DEMOS) {
    test(`renders ${example}`, async ({ page }, info) => {
      const backend = info.project.metadata.backend as string;
      const errors = await open(page, backend, example);
      const stats = await page.evaluate(() => window.motion.player!.stats);
      expect(stats.drawCalls).toBeGreaterThan(0);
      const png = await stillShot(page, "main", { path: join(outDir, `${example}-${backend}.png`), pause: true });
      expect(lumaSpread(png)).toBeGreaterThan(8);
      expect(errors.filter((e) => !/Warning/i.test(e))).toEqual([]);
    });
  }
});
