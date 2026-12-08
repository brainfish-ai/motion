// Mona Lisa (pointer gaze): the rendered irises must move toward the pointer
// in all 8 directions. Measured from pixels, not from the gaze controller's
// state: the face is tracked by template matching in screenshots of the live
// canvas (that is the head moving), and each iris is found as the dark centroid
// inside its socket outline, moved along with the skin just under that eye
// (screen motion minus socket motion is the eye turning in its socket).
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

/** Wait until the scene has drawn `frames` more frames and `ms` have passed (SwiftShader is slow). */
async function settle(page: Page, frames: number, ms: number) {
  const f0 = await page.evaluate(() => window.motion.frames);
  const t0 = Date.now();
  await page.waitForFunction((f) => window.motion.frames >= f, f0 + frames, { timeout: 90_000 });
  const left = ms - (Date.now() - t0);
  if (left > 0) await page.waitForTimeout(left);
}

// Pointer just past each canvas edge (still on the page, clamped to the
// viewport): gaze follows the pointer anywhere on the page.
const dirs: Record<string, [number, number]> = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1], TL: [-1, -1], TR: [1, -1], BL: [-1, 1], BR: [1, 1] };

// All 8 directions, checked in four tests of two so CI can run them on
// parallel runners (one sweep of all 8 took 1.6-3.2 min on SwiftShader).
// Each test loads the scene, takes its own centred reference frame and then
// sweeps its two directions in order, with the same checks as before.
const groups = [["L", "R"], ["U", "D"], ["TL", "TR"], ["BL", "BR"]];
test("mona lisa: the directions cover all 8", () => {
  expect(groups.flat().sort()).toEqual(Object.keys(dirs).sort());
});

for (const group of groups)
test(`mona lisa (${group.join(" ")}): the rendered irises follow the pointer, also from outside the canvas`, async ({ page }, info) => {
  test.skip(info.project.metadata.backend !== "webgl2", "one backend is enough: the gaze logic is the same");
  test.setTimeout(480_000);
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
  const s = fitH / 630; // pixel thresholds below are for a 630 px tall frame
  // Screenshots are clipped to her head (eyes and nose bridge) to keep them
  // cheap on software GPUs; coordinates below are within that clip.
  const clip = {
    x: Math.round(box.x + box.width / 2 - 0.75 * ppw),
    y: Math.round(box.y + box.height / 2 - 1.15 * ppw),
    width: Math.round(1.35 * ppw),
    height: Math.round(0.8 * ppw),
  };
  const toScreen = ([x, y]: number[]): [number, number] => [cx + x * ppw - clip.x, cy - y * ppw - clip.y];
  const outline = { l: sockets.l.map(toScreen), r: sockets.r.map(toScreen) };
  // A patch of her face down the nose bridge: it moves with the head only.
  const [fx, fy] = toScreen([-0.0895, 0.609]);
  // Just under each eye opening (the lower lid), where the surface is levelled
  // to the eye's depth: it moves exactly with that socket. (Further down, the
  // cheek has its own depth and, on the far side, foreshortens as she turns.)
  const under = Object.fromEntries((["l", "r"] as const).map((side) => {
    const c = sockets[side].reduce((a, p) => [a[0] + p[0] / sockets[side].length, a[1] + p[1] / sockets[side].length], [0, 0]);
    return [side, toScreen([c[0], c[1] - 0.032])];
  })) as Record<"l" | "r", [number, number]>;
  const shot = async (name?: string) => gray(await page.screenshot({ clip, path: name && join(outDir, `gaze-${name}.png`) }));
  // Mean brightness inside both sockets: a blink covers the dark iris with a light lid.
  const socketLuma = (g: Gray) => {
    const c = [irisCentroid(g, outline.l), irisCentroid(g, outline.r)];
    return c.reduce((a, p) => a + g.px[Math.round(p.y) * g.w + Math.round(p.x)], 0);
  };

  await page.mouse.move(cx, cy);
  await settle(page, 8, 4000);
  // Reference frame: the darker-eyed of two, so it is not mid-blink.
  const a = await shot(`centre-${group.join("")}`);
  await settle(page, 1, 400);
  const b = await shot();
  const centre = socketLuma(a) <= socketLuma(b) ? a : b;
  const rest = { l: irisCentroid(centre, outline.l), r: irisCentroid(centre, outline.r) };

  for (const name of group) {
    const [sx, sy] = dirs[name];
    const px = Math.min(vp.width - 2, Math.max(2, cx + sx * (box.width / 2 + 40)));
    const py = Math.min(vp.height - 2, Math.max(2, cy + sy * (box.height / 2 + 40)));
    await page.mouse.move(px, py, { steps: 8 });
    await settle(page, 4, 2000);
    // One frame per direction; up to two more if the first was caught mid-blink or mid-saccade.
    let failures: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await settle(page, 1, 500);
      const g = await shot(attempt ? undefined : name);
      // Head motion: how far the face moved.
      const face = track(centre, g, fx, fy, Math.round(22 * s), Math.round(16 * s), Math.round(16 * s));
      // Each socket's own motion: the skin just under the eye. (Her face has
      // depth, so the nose and the far eye move at different rates.)
      const iris = (["l", "r"] as const).map((side) => {
        const [ux, uy] = under[side];
        const sock = track(centre, g, ux, uy, Math.round(16 * s), Math.max(2, Math.round(3 * s)), Math.round(18 * s));
        // Iris motion on screen: measured inside the socket after it moved.
        const p = irisCentroid(g, outline[side].map(([x, y]) => [x + sock.dx, y + sock.dy]));
        return { side, dx: p.x - rest[side].x, dy: p.y - rest[side].y, sock };
      });
      for (const e of iris)
        console.log(`${name} eye ${e.side}: screen ${e.dx.toFixed(2)},${e.dy.toFixed(2)}  socket ${e.sock.dx.toFixed(2)},${e.sock.dy.toFixed(2)}  face ${face.dx.toFixed(2)},${face.dy.toFixed(2)}  in socket ${(e.dx - e.sock.dx).toFixed(2)},${(e.dy - e.sock.dy).toFixed(2)}`);
      failures = [];
      const check = (ok: boolean, what: string) => { if (!ok) failures.push(what); };
      if (sx)
        for (const e of iris) {
          // Sideways: each iris moves the pointer's way on screen...
          check(e.dx * sx > 3 * s, `${name} eye ${e.side} screen dx ${e.dx.toFixed(2)}`);
          // ...and turns in its socket, ahead of the head (looking down, the
          // lids follow and cover too much of the iris to measure this well).
          if (sy <= 0) check((e.dx - e.sock.dx) * sx > 0.5 * s, `${name} eye ${e.side} in-socket dx ${(e.dx - e.sock.dx).toFixed(2)}`);
        }
      if (sy) {
        // Up/down: the head's roll lifts one eye and drops the other, so use both eyes' mean.
        const dy = (iris[0].dy + iris[1].dy) / 2;
        check(dy * sy > 1.5 * s, `${name} mean screen dy ${dy.toFixed(2)}`);
      }
      if (!failures.length) break;
    }
    expect.soft(failures, `${name}: iris moved the wrong way or too little`).toEqual([]);
  }
  expect(errors).toEqual([]);
});
