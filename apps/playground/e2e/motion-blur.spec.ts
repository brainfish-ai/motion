import { statSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { decodePng } from "./png";

// The live motion blur page (motion-blur.html) runs examples/motion-blur.json
// on the opt-in webgpu-motion-blur / webgl-motion-blur bundles.

const wasmDir = join(import.meta.dirname, "..", "..", "..", "packages", "core", "wasm");
const BUNDLES = ["webgpu-motion-blur", "webgl-motion-blur"];

function bundleOf(bytes: number) {
  return BUNDLES.find((b) => statSync(join(wasmDir, b, "motion_sdk_bg.wasm"), { throwIfNoEntry: false })?.size === bytes) ?? `unknown (${bytes} B)`;
}

/** The canvas after a few more rendered frames, minus the control panel's corner. */
async function frame(page: Page) {
  const f = await page.evaluate(() => window.motionBlurDemo.frames);
  await page.waitForFunction((n) => window.motionBlurDemo.frames > n + 2, f);
  const clip = await page.locator("#view").boundingBox();
  return decodePng(await page.screenshot({ clip: clip!, timeout: 90_000 }));
}

/** Share of pixels outside the panel corner whose colour moved by more than 24. */
function changed(a: ReturnType<typeof decodePng>, b: ReturnType<typeof decodePng>) {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let n = 0;
  let total = 0;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      if (x < 400 && y > a.height - 260) continue;
      const i = (y * a.width + x) * a.channels;
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a.data[i + c] - b.data[i + c]));
      if (d > 24) n++;
      total++;
    }
  }
  return n / total;
}

test.describe("live motion blur", () => {
  test("live motion blur smears moving nodes and toggles off and on", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const wasm: string[] = [];
    const errors: string[] = [];
    page.on("response", async (r) => {
      if (r.url().endsWith(".wasm")) wasm.push(bundleOf((await r.body()).length));
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(`/motion-blur.html?backend=${backend}`);
    await page.waitForFunction(() => window.motionBlurDemo.error || window.motionBlurDemo.frames > 3);
    expect(await page.evaluate(() => window.motionBlurDemo.error ?? "")).toBe("");
    expect(await page.evaluate(() => window.motionBlurDemo.backend)).toBe(backend);
    expect(wasm).toEqual([backend === "webgpu" ? "webgpu-motion-blur" : "webgl-motion-blur"]);

    // t = 1: the box spins, the sphere dashes and the torus tumbles.
    await page.evaluate(() => {
      window.motionBlurDemo.control!.pause();
      window.motionBlurDemo.control!.seek(1);
    });
    const on = await frame(page);
    await page.evaluate(() => window.motionBlurDemo.control!.setBlur(false));
    const off = await frame(page);
    await page.evaluate(() => window.motionBlurDemo.control!.setBlur(true));
    const again = await frame(page);

    expect(changed(on, off)).toBeGreaterThan(0.002);
    expect(changed(on, again)).toBeLessThan(0.0005);
    expect(errors).toEqual([]);
  });
});
