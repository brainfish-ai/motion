// @motion-sdk/core/controls with a fake canvas and a hand-driven frame clock
// (no browser needed): damping, zoom limits, bounds, pinch and dispose.
import { test } from "node:test";
import assert from "node:assert/strict";
import { orbitControls } from "../src/controls.ts";

type Vec3 = [number, number, number];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// requestAnimationFrame driven by `frames(n)` at 60 Hz.
let now = 0;
let queued: ((t: number) => void) | null = null;
Object.assign(globalThis, {
  requestAnimationFrame: (f: (t: number) => void) => { queued = f; return 1; },
  cancelAnimationFrame: () => { queued = null; },
});
const frames = (n: number) => { for (let i = 0; i < n && queued; i++) { now += 1000 / 60; const f = queued; queued = null; f(now); } };

function rig(options: Parameters<typeof orbitControls>[2] = {}) {
  const canvas = new EventTarget() as EventTarget & Record<string, unknown>;
  Object.assign(canvas, {
    style: { touchAction: "auto" }, clientWidth: 800, clientHeight: 450,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 450 }),
  });
  const cams: (Vec3[] | null)[] = [];
  const player = { setCamera: (p?: Vec3 | null, t?: Vec3) => { cams.push(p ? [p, t!] : null); } };
  const c = orbitControls(player as never, canvas as never, { position: [0, 0, 8], target: [0, 0, 0], ...options });
  const fire = (type: string, init: Record<string, unknown>) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { button: 0, clientX: 400, clientY: 225, deltaMode: 0, ...init });
    canvas.dispatchEvent(e);
  };
  return { c, canvas, cams, fire };
}

test("drag orbits with damping: the camera keeps gliding after release, then settles", () => {
  const { c, fire } = rig();
  frames(1);
  fire("pointerdown", { pointerId: 1 });
  fire("pointermove", { pointerId: 1, clientX: 300 });
  fire("pointerup", { pointerId: 1 });
  frames(1);
  const a = c.view().position;
  frames(2);
  const b = c.view().position;
  assert.ok(dist(a, b) > 1e-3, "still moving a frame after release (damped glide)");
  frames(240);
  const settled = c.view().position;
  frames(10);
  assert.ok(dist(settled, c.view().position) < 1e-4, "settles");
  assert.ok(Math.abs(dist(settled, [0, 0, 0]) - 8) < 1e-6, "orbit keeps the distance");
  assert.ok(Math.abs(settled[0]) > 1, "moved around the target");
});

test("wheel zoom stops at minDistance and maxDistance", () => {
  const { c, fire } = rig({ minDistance: 2, maxDistance: 12, zoomToCursor: false });
  for (let i = 0; i < 40; i++) { fire("wheel", { deltaY: -200 }); frames(5); }
  frames(200);
  assert.ok(Math.abs(dist(c.view().position, c.view().target) - 2) < 1e-6, "clamped at minDistance");
  for (let i = 0; i < 40; i++) { fire("wheel", { deltaY: 200 }); frames(5); }
  frames(200);
  assert.ok(Math.abs(dist(c.view().position, c.view().target) - 12) < 1e-6, "clamped at maxDistance");
});

test("wheel cancels page scroll; zoom toward the cursor keeps the target inside bounds", () => {
  const bounds = { min: [-1, -1, -1] as Vec3, max: [1, 1, 1] as Vec3 };
  const { c, canvas, fire } = rig({ minDistance: 0.3, bounds });
  let prevented = false;
  canvas.addEventListener("wheel", (e) => { prevented = e.defaultPrevented; });
  for (let i = 0; i < 30; i++) { fire("wheel", { deltaY: -200, clientX: 790, clientY: 10 }); frames(4); }
  frames(200);
  assert.ok(prevented);
  const t = c.view().target;
  t.forEach((v, i) => assert.ok(v >= bounds.min[i] - 1e-9 && v <= bounds.max[i] + 1e-9, `target ${t} inside bounds`));
  assert.ok(t[0] > 0.05 && t[1] > 0.05, "dollied toward the upper-right pointer");
});

test("two-finger pinch zooms in (touch)", () => {
  const { c, canvas, fire } = rig({ zoomToCursor: false });
  assert.equal((canvas.style as { touchAction: string }).touchAction, "none");
  fire("pointerdown", { pointerId: 1, clientX: 350 });
  fire("pointerdown", { pointerId: 2, clientX: 450 });
  fire("pointermove", { pointerId: 2, clientX: 650 });
  fire("pointerup", { pointerId: 1 }); fire("pointerup", { pointerId: 2 });
  frames(240);
  assert.ok(dist(c.view().position, c.view().target) < 4, "spread x3 brings the camera ~3x closer");
});

test("flyTo lands on the view; dispose restores touch-action and hands the camera back", () => {
  const { c, canvas, cams } = rig();
  c.flyTo({ position: [3, 1, 3], target: [0, 1, 0] }, 0.5);
  frames(60);
  assert.ok(dist(c.view().position, [3, 1, 3]) < 1e-6);
  c.dispose();
  assert.equal((canvas.style as { touchAction: string }).touchAction, "auto");
  assert.equal(cams.at(-1), null);
});
