// Mona Lisa (pointer gaze): the rendered irises must move toward the pointer
// in all 8 directions. Measured from pixels, not from the gaze controller's
// state: the face is tracked by template matching in screenshots of the live
// canvas (that is the head moving), and each iris is found as the dark centroid
// inside its socket outline, moved along with the face (screen motion minus
// face motion is the eye turning in its socket).
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { decodePng } from "./png";
import { gaze } from "../../../examples/ts/mona-lisa-eyes";

// The two eye-socket outlines, world units (plain JSON; .json5 so the scene checks skip it).
const sockets: Record<"l" | "r", [number, number][]> = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "..", "examples", "gen", "mona_lisa_sockets.json5"), "utf8"),
);

const outDir = process.env.SCREENSHOT_DIR ?? join(import.meta.dirname, "..", "test-results", "screenshots");
mkdirSync(outDir, { recursive: true });

type Gray = { w: number; h: number; px: Float32Array };
const gray = (png: Buffer): Gray => {
  const { width, height, channels, data } = decodePng(png);
  const px = new Float32Array(width * height);
  for (let i = 0; i < px.length; i++) px[i] = 0.299 * data[i * channels] + 0.587 * data[i * channels + 1] + 0.114 * data[i * channels + 2];
  return { w: width, h: height, px };
};

/** Where the `tw` x `th` patch of `a` centred at (cx, cy) went in `b` (sub-pixel), and how well it matched. */
function track(a: Gray, b: Gray, cx: number, cy: number, tw: number, th: number, search: number) {
  const x0 = Math.round(cx - tw), y0 = Math.round(cy - th), W = 2 * tw, H = 2 * th;
  let ma = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) ma += a.px[(y0 + y) * a.w + x0 + x];
  ma /= W * H;
  const score = (dx: number, dy: number) => {
    let mb = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) mb += b.px[(y0 + dy + y) * b.w + x0 + dx + x];
    mb /= W * H;
    let ab = 0, aa = 0, bb = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const p = a.px[(y0 + y) * a.w + x0 + x] - ma, q = b.px[(y0 + dy + y) * b.w + x0 + dx + x] - mb;
        ab += p * q; aa += p * p; bb += q * q;
      }
    return ab / Math.sqrt(aa * bb + 1e-9);
  };
  let best = { s: -2, dx: 0, dy: 0 };
  for (let dy = -search; dy <= search; dy++) for (let dx = -search; dx <= search; dx++) {
    const s = score(dx, dy);
    if (s > best.s) best = { s, dx, dy };
  }
  const sub = (m: number, c: number, p: number) => { const d = m - 2 * c + p; return d < 0 ? Math.max(-0.5, Math.min(0.5, (m - p) / (2 * d))) : 0; };
  const { s, dx, dy } = best;
  return { s, dx: dx + sub(score(dx - 1, dy), s, score(dx + 1, dy)), dy: dy + sub(score(dx, dy - 1), s, score(dx, dy + 1)) };
}

/**
 * Where the iris is inside an eye socket: the centroid of the socket's darkest
 * pixels (the iris and pupil; the sclera and skin are lighter), inside the
 * socket outline (`poly`, screen px, shrunk toward its centre to skip the rim).
 */
function irisCentroid(g: Gray, poly: [number, number][]) {
  const n = poly.length;
  const mx = poly.reduce((a, p) => a + p[0], 0) / n, my = poly.reduce((a, p) => a + p[1], 0) / n;
  const pts = poly.map(([x, y]) => [mx + (x - mx) * 0.8, my + (y - my) * 0.8]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const inside = (x: number, y: number) => {
    let c = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const px: [number, number, number][] = [];
  for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++)
    for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++)
      if (inside(x + 0.5, y + 0.5)) px.push([x, y, g.px[y * g.w + x]]);
  const sorted = px.map((p) => p[2]).sort((a, b) => a - b);
  const thr = sorted[Math.floor(sorted.length * 0.4)];
  let sw = 0, sx = 0, sy = 0;
  for (const [x, y, v] of px) {
    const w = Math.max(0, thr - v) ** 2;
    sw += w; sx += w * x; sy += w * y;
  }
  return { x: sx / sw, y: sy / sw };
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

/** Wait until the scene has drawn `frames` more frames and `ms` have passed (SwiftShader is slow). */
async function settle(page: Page, frames: number, ms: number) {
  const f0 = await page.evaluate(() => window.motion.frames);
  const t0 = Date.now();
  await page.waitForFunction((f) => window.motion.frames >= f, f0 + frames, { timeout: 90_000 });
  const left = ms - (Date.now() - t0);
  if (left > 0) await page.waitForTimeout(left);
}

test("mona lisa: the rendered irises follow the pointer in all 8 directions, also from outside the canvas", async ({ page }, info) => {
  test.skip(info.project.metadata.backend !== "webgl2", "one backend is enough: the gaze logic is the same");
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/?example=mona-lisa-eyes&backend=webgl2");
  await page.waitForFunction(() => window.motion?.error || (window.motion?.frames ?? 0) > 3);
  expect(await page.evaluate(() => window.motion.error ?? "")).toBe("");
  const view = page.locator("#view");
  const box = (await view.boundingBox())!;
  const vp = page.viewportSize()!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;

  // World -> canvas px: camera at z = 5.6, 40° vertical field of view, widened
  // to keep a 16:9 frame's width in view when the canvas is narrower.
  const fitH = Math.min(box.height, (box.width * 9) / 16);
  const ppw = fitH / (2 * 5.6 * Math.tan((20 * Math.PI) / 180));
  const toScreen = ([x, y]: number[]): [number, number] => [box.width / 2 + x * ppw, box.height / 2 - y * ppw];
  const s = fitH / 630; // pixel thresholds below are for a 630 px tall frame
  const outline = { l: sockets.l.map(toScreen), r: sockets.r.map(toScreen) };
  // A patch of her face down the nose bridge: it moves with the head only.
  const [fx, fy] = toScreen([-0.0895, 0.609]);

  const grab = async (name: string): Promise<Gray[]> => {
    // Three frames a moment apart; medians below ignore one caught mid-blink.
    const out: Gray[] = [gray(await view.screenshot({ path: join(outDir, `gaze-${name}.png`) }))];
    for (let i = 0; i < 2; i++) {
      await settle(page, 1, 300);
      out.push(gray(await view.screenshot()));
    }
    return out;
  };

  await page.mouse.move(cx, cy);
  await settle(page, 10, 4000);
  const centre = await grab("centre");
  const rest = { l: irisCentroid(centre[0], outline.l), r: irisCentroid(centre[0], outline.r) };

  // Pointer just past each canvas edge (still on the page, clamped to the
  // viewport): gaze follows the pointer anywhere on the page.
  const dirs: Record<string, [number, number]> = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1], TL: [-1, -1], TR: [1, -1], BL: [-1, 1], BR: [1, 1] };
  for (const [name, [sx, sy]] of Object.entries(dirs)) {
    const px = Math.min(vp.width - 2, Math.max(2, cx + sx * (box.width / 2 + 40)));
    const py = Math.min(vp.height - 2, Math.max(2, cy + sy * (box.height / 2 + 40)));
    await page.mouse.move(px, py, { steps: 8 });
    await settle(page, 6, 2500);
    const frames = await grab(name);
    // Head motion: how far the face moved.
    const faces = frames.map((g) => track(centre[0], g, fx, fy, Math.round(22 * s), Math.round(16 * s), Math.round(16 * s)));
    const face = { dx: median(faces.map((f) => f.dx)), dy: median(faces.map((f) => f.dy)) };
    // Iris motion on screen: measured inside the socket after it moved with the face.
    const iris = (["l", "r"] as const).map((side) => {
      const at = frames.map((g, i) => irisCentroid(g, outline[side].map(([x, y]) => [x + faces[i].dx, y + faces[i].dy])));
      return { side, dx: median(at.map((p) => p.x - rest[side].x)), dy: median(at.map((p) => p.y - rest[side].y)) };
    });
    for (const e of iris)
      console.log(`${name} eye ${e.side}: screen ${e.dx.toFixed(2)},${e.dy.toFixed(2)}  face ${face.dx.toFixed(2)},${face.dy.toFixed(2)}  in socket ${(e.dx - face.dx).toFixed(2)},${(e.dy - face.dy).toFixed(2)}`);
    if (sx)
      for (const e of iris) {
        // Sideways: each iris moves the pointer's way on screen...
        expect.soft(e.dx * sx, `${name} eye ${e.side} screen dx ${e.dx}`).toBeGreaterThan(3 * s);
        // ...and turns in its socket, ahead of the head (looking down, the
        // lids follow and cover too much of the iris to measure this well).
        if (sy <= 0) expect.soft((e.dx - face.dx) * sx, `${name} eye ${e.side} in-socket dx ${e.dx - face.dx}`).toBeGreaterThan(0.5 * s);
      }
    if (sy) {
      // Up/down: the head's roll lifts one eye and drops the other, so use both eyes' mean.
      const dy = (iris[0].dy + iris[1].dy) / 2;
      expect.soft(dy * sy, `${name} mean screen dy ${dy}`).toBeGreaterThan(1.5 * s);
    }
  }
  expect(errors).toEqual([]);
});
