import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { lumaSpread } from "./png";

const outDir = process.env.SCREENSHOT_DIR ?? join(import.meta.dirname, "..", "test-results", "screenshots");
mkdirSync(outDir, { recursive: true });

async function open(page: Page, backend: string, extra = "") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || /Invalid|error/i.test(m.text())) errors.push(m.text());
  });
  await page.goto(`/?backend=${backend}&notitle${extra}`);
  await page.waitForFunction(() => window.game?.error || (window.game?.ready && window.game.frames > 3));
  expect(await page.evaluate(() => window.game.error ?? "")).toBe("");
  expect(await page.evaluate(() => window.game.player!.backend)).toBe(backend);
  return errors;
}

/** Hold a key until the simulation has advanced `ticks` ticks (the software GPU renders a few frames a second). */
async function hold(page: Page, key: string, ticks: number) {
  const start = (await page.evaluate(() => window.game.state()!.tick)) as number;
  await page.keyboard.down(key);
  await page.waitForFunction((t) => window.game.state()!.tick >= t, start + ticks, { timeout: 150_000 });
  await page.keyboard.up(key);
}

test.describe("motion city", () => {
  test("loads and renders the city", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const errors = await open(page, backend);
    const stats = await page.evaluate(() => window.game.player!.stats);
    expect(stats.drawCalls).toBeGreaterThan(0);
    expect(stats.instances).toBeGreaterThan(20);
    await page.waitForTimeout(1000);
    const png = await page.locator("#stage").screenshot({ path: join(outDir, `city-${backend}.png`) });
    expect(lumaSpread(png)).toBeGreaterThan(8);
    expect(errors).toEqual([]);
  });

  test("the player walks", async ({ page }, info) => {
    const errors = await open(page, info.project.metadata.backend as string);
    const a = (await page.evaluate(() => window.game.state()))!;
    expect(a.state).toBe("foot");
    await hold(page, "KeyW", 40);
    const b = (await page.evaluate(() => window.game.state()))!;
    expect(a.z - b.z).toBeGreaterThan(1.5);
    expect(errors).toEqual([]);
  });

  test("traffic drives and people walk", async ({ page }, info) => {
    const errors = await open(page, info.project.metadata.backend as string);
    const s = (await page.evaluate(() => window.game.state()))!;
    expect(s.traffic).toBeGreaterThan(12);
    expect(s.trafficMiles).toBeGreaterThan(30);
    expect(s.people).toBeGreaterThan(15);
    expect(errors).toEqual([]);
  });

  test("a car can be entered, driven and left", async ({ page }, info) => {
    const errors = await open(page, info.project.metadata.backend as string);
    const near = (await page.evaluate(() => window.game.state()))!;
    expect(near.nearestCarDistance).toBeLessThan(4.5);
    await page.keyboard.press("KeyE");
    await page.waitForFunction(() => window.game.state()!.state === "driving", null, { timeout: 120_000 });
    const a = (await page.evaluate(() => window.game.state()))!;
    expect(a.car).toBe(near.nearestCar);
    await hold(page, "ArrowUp", 90);
    const b = (await page.evaluate(() => window.game.state()))!;
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(5);
    // Stop, then get out.
    await hold(page, "Space", 120);
    await page.keyboard.press("KeyE");
    await page.waitForFunction(() => window.game.state()!.state === "foot", null, { timeout: 120_000 });
    expect(errors).toEqual([]);
  });

  test("a ringing phone booth starts a job", async ({ page }, info) => {
    const errors = await open(page, info.project.metadata.backend as string);
    expect((await page.evaluate(() => window.game.state()))!.job).toBeNull();
    // The booth is just south of the spawn point: walk into it.
    await page.keyboard.down("KeyS");
    await page.waitForFunction(() => window.game.state()!.job !== null, null, { timeout: 150_000 });
    await page.keyboard.up("KeyS");
    await expect(page.locator("#mission")).toContainText("STREET RACE");
    await expect(page.locator("#minimap")).toBeVisible();
    expect(errors).toEqual([]);
  });
});
