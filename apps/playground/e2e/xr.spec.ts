// WebXR through @motion-sdk/core/xr on an emulated headset (IWER, installed
// by xr.html?emulate): enter an immersive session, render both eyes with the
// headset's poses, and drive the controller and hand rig.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { decodePng } from "./png";

const outDir = process.env.SCREENSHOT_DIR ?? join(import.meta.dirname, "..", "test-results", "screenshots");
mkdirSync(outDir, { recursive: true });

/** Emulated device as the page holds it (IWER's XRDevice). */
type Vec = { set(x: number, y: number, z: number): void };
type Device = {
  position: Vec;
  primaryInputMode: "controller" | "hand";
  controllers: Record<"left" | "right", { position: Vec; updateButtonValue(id: string, v: number): void }>;
};

declare global {
  interface Window {
    __device: () => Device;
  }
}

async function eyes(page: Page, name: string) {
  // Read the layer from the player after the next XR frame. Playwright's
  // element screenshot of the XR canvas hangs in CI: IWER reparents that
  // canvas into a fullscreen overlay and resizes it, so the locator waits
  // for layout stability until the test times out ("Frame has been detached").
  const dataUrl = await page.evaluate(() => window.motionXR.player!.snapshot());
  const png = Buffer.from(dataUrl.split(",")[1]!, "base64");
  writeFileSync(join(outDir, `${name}.png`), png);
  const { width, height, channels, data } = decodePng(png);
  /** Mean luma over a box given in 0..1 of each eye (left half, right half). */
  const luma = (eye: 0 | 1, x0: number, y0: number, x1: number, y1: number) => {
    const half = width / 2;
    let sum = 0;
    let n = 0;
    for (let y = Math.floor(y0 * height); y < y1 * height; y++) {
      for (let x = Math.floor(eye * half + x0 * half); x < eye * half + x1 * half; x++) {
        const i = (y * width + x) * channels;
        sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        n++;
      }
    }
    return sum / n;
  };
  return { width, height, data, channels, luma };
}

async function frames(page: Page, more: number) {
  const now = await page.evaluate(() => window.motionXR.player!.stats.xrFrames);
  await page.waitForFunction((n) => window.motionXR.player!.stats.xrFrames > n, now + more);
}

/** Which nodes are visible in the engine's document (`visible` is omitted when true). */
const visible = (page: Page) =>
  page.evaluate(() => {
    const nodes = (JSON.parse(window.motionXR.player!.document()) as { nodes: Record<string, { visible?: boolean }> }).nodes;
    return Object.fromEntries(Object.entries(nodes).map(([id, n]) => [id, n.visible !== false]));
  });

test.describe("webxr", () => {
  // IWER sizes the XR layer to the window. The default 1280x720 viewport
  // makes each stereo frame too expensive on CI SwiftShader: the WebGPU
  // run finished the controller shots then hit the 120s test timeout on
  // the next evaluate. 640x400 is enough to see parallax and coverage.
  test.use({ viewport: { width: 640, height: 400 } });

  test("enters an emulated immersive session with stereo views, controllers and hands", async ({ page }, info) => {
    const backend = info.project.metadata.backend as string;
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" || /Invalid|error/i.test(m.text())) errors.push(m.text());
    });
    await page.goto(`/xr.html?emulate&backend=${backend}`);
    await page.waitForFunction(() => window.motionXR.error || window.motionXR.frames > 0);
    expect(await page.evaluate(() => window.motionXR.error ?? "")).toBe("");
    expect(await page.evaluate(() => window.motionXR.player!.backend)).toBe(backend);
    await page.evaluate(() => (window.__device = () => window.motionXR.device as Device));

    // Enter through the VR button, as a user would (a real click).
    const button = page.getByRole("button", { name: "Enter VR" });
    await expect(button).toBeEnabled();
    await button.click();
    await page.waitForFunction(() => (window.motionXR.player!.stats.xrFrames ?? 0) > 0);
    const stats = await page.evaluate(() => window.motionXR.player!.stats);
    expect(stats.views).toBe(2);
    expect(stats.drawCalls).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.motionXR.player!.mode)).toBe("immersive-vr");
    await expect(page.getByRole("button", { name: "Exit VR" })).toBeVisible();

    // Both controllers are tracked: their rays and grips are shown.
    await page.waitForFunction(() => window.motionXR.player!.stats.controllers === 2);
    await frames(page, 1);
    let nodes = await visible(page);
    for (const id of ["xr_left_ray", "xr_right_ray", "xr_left_grip", "xr_right_grip"]) expect(nodes[id], id).toBe(true);
    expect(nodes.xr_left_hand).toBe(false);

    // Stereo: each eye is a full render, and the two differ (parallax).
    const stereo = await eyes(page, `${backend}-xr-stereo`);
    expect(stereo.luma(0, 0, 0, 1, 1)).toBeGreaterThan(3);
    let differing = 0;
    const half = stereo.width / 2;
    for (let y = 0; y < stereo.height; y += 4) {
      for (let x = 0; x < half; x += 4) {
        const a = (y * stereo.width + x) * stereo.channels;
        const b = (y * stereo.width + x + half) * stereo.channels;
        if (Math.abs(stereo.data[a] - stereo.data[b]) + Math.abs(stereo.data[a + 1] - stereo.data[b + 1]) > 24) differing++;
      }
    }
    expect(differing).toBeGreaterThan(10);

    // Head pose drives the view: looking from 1 m higher changes what each eye sees.
    const before = stereo.luma(0, 0, 0.6, 1, 1);
    await page.evaluate(() => window.__device().position.set(0, 2.8, 0));
    const higher = await eyes(page, `${backend}-xr-higher`);
    expect(Math.abs(higher.luma(0, 0, 0.6, 1, 1) - before)).toBeGreaterThan(1);
    await page.evaluate(() => window.__device().position.set(0, 1.6, 0));

    // A controller held right in front of the eyes covers a good part of the view.
    await page.evaluate(() => window.__device().controllers.right.position.set(5, 1.6, 0));
    const away = await eyes(page, `${backend}-xr-controller-away`);
    await page.evaluate(() => window.__device().controllers.right.position.set(0, 1.55, -0.3));
    const near = await eyes(page, `${backend}-xr-controller-near`);
    let covered = 0;
    let total = 0;
    for (let i = 0; i < near.data.length; i += near.channels * 16) {
      total++;
      if (Math.abs(near.data[i] - away.data[i]) + Math.abs(near.data[i + 1] - away.data[i + 1]) + Math.abs(near.data[i + 2] - away.data[i + 2]) > 30) covered++;
    }
    expect(covered / total).toBeGreaterThan(0.01);

    // The trigger selects: the scene's state machine gets `xr_select`.
    expect(await page.evaluate(() => window.motionXR.player!.machineStates().orb)).toBe("idle");
    await page.evaluate(() => window.__device().controllers.right.updateButtonValue("trigger", 1));
    await frames(page, 1);
    await page.evaluate(() => window.__device().controllers.right.updateButtonValue("trigger", 0));
    await page.waitForFunction(() => window.motionXR.player!.machineStates().orb === "lit");

    // Hand tracking: joints replace the controllers.
    await page.evaluate(() => (window.__device().primaryInputMode = "hand"));
    await page.waitForFunction(() => window.motionXR.player!.stats.hands === 2);
    await frames(page, 1);
    nodes = await visible(page);
    expect(nodes.xr_left_hand).toBe(true);
    expect(nodes.xr_right_hand).toBe(true);
    expect(nodes.xr_right_ray).toBe(false);
    await eyes(page, `${backend}-xr-hands`);

    // Leaving XR returns to the preview and hides the rig.
    await page.evaluate(() => window.motionXR.player!.exit());
    await page.waitForFunction(() => window.motionXR.player!.session === null);
    const previewFrames = await page.evaluate(() => window.motionXR.frames);
    await page.waitForFunction((n) => window.motionXR.frames > n, previewFrames);
    nodes = await visible(page);
    expect(nodes.xr_left_hand).toBe(false);
    await expect(page.getByRole("button", { name: "Enter VR" })).toBeVisible();
    expect(await page.evaluate(() => window.motionXR.player!.stats.rejected)).toBe(0);
    expect(await page.locator("#error").textContent()).toBe("");
    expect(errors).toEqual([]);
  });
});
