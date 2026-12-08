import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { stillShot } from "./capture";
import { decodePng } from "./png";

// Physics runs live in the browser from the opt-in physics bundle
// (webgpu-physics / webgl-physics), which the loader picks for scenes with
// bodies, shatter, cloth, flood water, joints or soft tissue.

const dropScene = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "physics-drop.json"), "utf8"));

const wasmDir = join(import.meta.dirname, "..", "..", "..", "packages", "core", "wasm");
const BUNDLES = ["webgpu", "webgpu-authoring", "webgl", "webgpu-splat", "webgl-splat", "webgpu-physics", "webgl-physics"];

/**
 * Name the bundle a fetched wasm file is. Vite renames assets with a hash, so
 * match on the byte length of the built bundles in packages/core/wasm.
 */
function bundleOf(bytes: number) {
  return BUNDLES.find((b) => statSync(join(wasmDir, b, "motion_sdk_bg.wasm"), { throwIfNoEntry: false })?.size === bytes) ?? `unknown (${bytes} B)`;
}

/** Open a playground example and record which wasm bundles the page fetched. */
async function open(page: Page, backend: string, example: string) {
  const wasm: string[] = [];
  const errors: string[] = [];
  page.on("response", async (r) => {
    if (r.url().endsWith(".wasm")) wasm.push(bundleOf((await r.body()).length));
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(`/?example=${example}&backend=${backend}`);
  await page.waitForFunction(() => window.motion?.error || (window.motion?.frames ?? 0) > 3);
  expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
  expect(await page.evaluate(() => window.motion.player!.backend)).toBe(backend);
  return { wasm, errors };
}

/** Pause at `t`, wait for a few rendered frames and grab the canvas. */
async function frameAt(page: Page, t: number) {
  await page.evaluate((time) => {
    window.motion.player!.pause();
    window.motion.player!.seek(time);
  }, t);
  const f = await page.evaluate(() => window.motion.frames);
  await page.waitForFunction((n) => window.motion.frames > n + 2, f);
  return decodePng(await stillShot(page, "#view"));
}

/** Mean absolute per-channel difference between two same-size frames, 0-255. */
function meanDiff(a: ReturnType<typeof decodePng>, b: ReturnType<typeof decodePng>) {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.data.length; i += a.channels) {
    for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c] - b.data[i + c]);
    n += 3;
  }
  return sum / n;
}

test.describe("physics", () => {
  test("a physics demo loads the physics bundle and moves", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const { wasm, errors } = await open(page, backend, "physics-demolition");
    const bundle = backend === "webgpu" ? "webgpu-physics" : "webgl-physics";
    expect(wasm).toEqual([bundle]);
    // The playground keeps its player across demos, so load a fixture with a
    // fixed camera and one falling crate: any change between frames is the
    // simulation, not camera or keyframe motion.
    await page.evaluate((s) => window.motion.player!.load(s), dropScene);
    const early = await frameAt(page, 0);
    const late = await frameAt(page, 2.5);
    const again = await frameAt(page, 0);
    expect(meanDiff(early, late)).toBeGreaterThan(1);
    // Simulated once on load, so scrubbing back gives the same frame.
    expect(meanDiff(early, again)).toBeLessThan(0.5);
    expect(errors).toEqual([]);
  });

  test("without the physics bundle bodies stay put", async ({ page }, info) => {
    // Control for the test above: the authoring bundle has no physics, so the
    // same fixture renders the crate where it starts at every time.
    const backend = info.project.metadata.backend as string;
    const { wasm, errors } = await open(page, backend, "slide-hero");
    expect(wasm).toEqual([backend === "webgpu" ? "webgpu-authoring" : "webgl"]);
    await page.evaluate((s) => window.motion.player!.load(s), dropScene);
    const early = await frameAt(page, 0);
    const late = await frameAt(page, 2.5);
    expect(meanDiff(early, late)).toBeLessThan(0.5);
    expect(errors).toEqual([]);
  });
});
