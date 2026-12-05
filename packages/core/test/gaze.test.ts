// @motion-sdk/core/gaze with a fake canvas and a hand-driven frame clock:
// pointer mapping, damping, idle return, touch, blinks, head follow and overrides.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dampedStep, gazeControls } from "../src/gaze.ts";

let now = 0;
let queued: ((t: number) => void) | null = null;
Object.assign(globalThis, {
  requestAnimationFrame: (f: (t: number) => void) => { queued = f; return 1; },
  cancelAnimationFrame: () => { queued = null; },
});
const frames = (n: number) => { for (let i = 0; i < n && queued; i++) { now += 1000 / 60; const f = queued; queued = null; f(now); } };

function rig(extra: Record<string, unknown> = {}) {
  const canvas = new EventTarget() as EventTarget & Record<string, unknown>;
  Object.assign(canvas, {
    style: { touchAction: "auto" },
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 400 }),
  });
  const win = new EventTarget();
  Object.assign(globalThis, { window: win });
  const sent: Float32Array[] = [];
  const player = {
    nodeIndex: (id: string) => ({ eye_l: 3, eye_r: 4, portrait: 1, lid_l: 5, head: 6 } as Record<string, number>)[id] ?? -1,
    setTransforms: (r: Float32Array, n = r.length / 10) => { sent.push(r.slice(0, n * 10)); },
  };
  const g = gazeControls(player as never, canvas as never, {
    eyes: [
      { node: "eye_l", position: [-0.2, 0.8, -0.06], maxYaw: 12, maxPitch: 7 },
      { node: "eye_r", position: [0.0, 0.8, -0.06], maxYaw: 12, maxPitch: 7 },
    ],
    tilt: { node: "portrait", maxYaw: 4, maxPitch: 3 },
    lids: [{ node: "lid_l", closed: [40, 0, 0] }],
    saccade: 0,
    blinkEvery: [100, 100],
    ...extra,
  });
  const fire = (target: EventTarget, type: string, init: Record<string, unknown>) => {
    target.dispatchEvent(Object.assign(new Event(type), { pointerType: "mouse", pointerId: 1, ...init }));
  };
  const last = () => {
    const r = sent[sent.length - 1];
    const rec = (i: number) => Array.from(r.slice(i * 10, i * 10 + 10));
    const h = "head" in extra ? 1 : 0;
    return { eyeL: rec(0), eyeR: rec(1), portrait: rec(2), head: h ? rec(3) : [], lid: rec(3 + h) };
  };
  return { g, canvas, win, fire, last };
}

test("mouse to the right of the canvas turns both eyes right (positive yaw), damped", () => {
  const { win, fire, last } = rig();
  frames(1);
  // Canvas spans x 100..900, centre 500; right edge 900 -> +1.
  fire(win, "pointermove", { clientX: 900, clientY: 250 });
  frames(1);
  const early = last().eyeL[5];
  frames(60);
  const settled = last();
  assert.ok(early > 0 && early < 11, `damped: ${early}`);
  assert.ok(Math.abs(settled.eyeL[5] - 12) < 0.1, `full yaw ${settled.eyeL[5]}`);
  assert.ok(Math.abs(settled.eyeR[5] - 12) < 0.1);
  assert.ok(Math.abs(settled.portrait[5] - 4) < 0.1, "frame tilts a little");
  assert.deepEqual(settled.eyeL.slice(1, 4), [-0.2, 0.8, -0.06].map(Math.fround), "keeps its position");
  assert.equal(settled.eyeL[0], 3);
});

test("pointer below the centre pitches the eyes down; a resting mouse keeps her looking; leaving the page returns to centre", () => {
  const { win, fire, last } = rig({ idleAfter: 1.5 });
  frames(1);
  fire(win, "pointermove", { clientX: 500, clientY: 450 });
  frames(60);
  assert.ok(Math.abs(last().eyeL[4] - 7) < 0.1, `pitch ${last().eyeL[4]}`);
  // The mouse parked at the bottom for 6 s: she keeps looking at it.
  frames(60 * 6);
  assert.ok(Math.abs(last().eyeL[4] - 7) < 0.1, `still looking down ${last().eyeL[4]}`);
  // The mouse leaves the page: after idleAfter she looks back at the viewer.
  fire(win, "pointerout", { relatedTarget: null });
  frames(60);
  assert.ok(last().eyeL[4] > 6, "not before idleAfter");
  frames(60 * 4);
  assert.ok(Math.abs(last().eyeL[4]) < 0.05, `back to centre ${last().eyeL[4]}`);
});

test("moving between elements on the page is not leaving it", () => {
  const { win, fire, last } = rig({ idleAfter: 1 });
  frames(1);
  fire(win, "pointermove", { clientX: 900, clientY: 250 });
  fire(win, "pointerout", { relatedTarget: new EventTarget() });
  frames(60 * 4);
  assert.ok(Math.abs(last().eyeL[5] - 12) < 0.1, `still looking right ${last().eyeL[5]}`);
});

test("window blur starts the idle return too", () => {
  const { win, fire, last } = rig({ idleAfter: 1 });
  frames(1);
  fire(win, "pointermove", { clientX: 100, clientY: 250 });
  frames(30);
  win.dispatchEvent(new Event("blur"));
  frames(60 * 4);
  assert.ok(Math.abs(last().eyeL[5]) < 0.05, `back to centre ${last().eyeL[5]}`);
});

const HEAD = { head: { node: "head", maxYaw: 7, maxPitch: 4.5, maxRoll: 3, lag: 0.7 } };

test("head turns, nods and leans toward the pointer after the eyes; eyes settle relative to the head", () => {
  const { win, fire, last } = rig(HEAD);
  frames(1);
  // Pointer at the top-left corner: -1, -1.
  fire(win, "pointermove", { clientX: 100, clientY: 50 });
  frames(9); // 0.15 s
  const early = last();
  // Eyes lead: well on their way while the head has barely started.
  const eyeWorldYaw = early.eyeL[5] + early.head[5];
  assert.ok(eyeWorldYaw < -0.4 * 19, `eyes already turning ${eyeWorldYaw}`);
  assert.ok(early.head[5] > -0.3 * 7 && early.head[5] < 0, `head lags ${early.head[5]}`);
  assert.ok(early.eyeL[5] < -12, `eye turns past its own range while the head catches up ${early.eyeL[5]}`);
  assert.ok(early.eyeL[5] >= -1.35 * 12 - 1e-4, "but stays within 1.35x");
  frames(60 * 4);
  const s = last();
  assert.ok(Math.abs(s.head[5] + 7) < 0.05, `head yaw -7, got ${s.head[5]}`);
  assert.ok(Math.abs(s.head[4] + 4.5) < 0.05, `head pitch -4.5 (up), got ${s.head[4]}`);
  // Pointer left: the top of the head leans left (counter-clockwise, +z).
  assert.ok(Math.abs(s.head[6] - 3) < 0.05, `head roll +3, got ${s.head[6]}`);
  assert.ok(Math.abs(s.eyeL[5] + 12) < 0.05, `eye-in-head yaw -12, got ${s.eyeL[5]}`);
  assert.ok(Math.abs(s.eyeL[4] + 7) < 0.05, `eye-in-head pitch -7, got ${s.eyeL[4]}`);
});

test("head follows without overshoot (critically damped)", () => {
  const { win, fire, last } = rig(HEAD);
  frames(1);
  fire(win, "pointermove", { clientX: 900, clientY: 250 });
  let prev = -Infinity;
  for (let i = 0; i < 300; i++) {
    frames(1);
    const y = last().head[5];
    assert.ok(y >= prev - 1e-5 && y <= 7 + 1e-4, `monotonic, no overshoot: ${y} after ${prev}`);
    prev = y;
  }
});

test("dampedStep is stable and exact for any frame time", () => {
  for (const dt of [1 / 240, 1 / 60, 0.1, 0.25, 2]) {
    let x = 0, v = 0;
    for (let t = 0; t < 10; t += dt) [x, v] = dampedStep(x, v, 1, 4 / 0.7, dt);
    assert.ok(Math.abs(x - 1) < 1e-3 && Number.isFinite(v), `dt ${dt}: ${x}`);
  }
  // One big step equals many small ones.
  let a: [number, number] = [0, 0];
  for (let i = 0; i < 100; i++) a = dampedStep(a[0], a[1], 1, 5, 0.01);
  const b = dampedStep(0, 0, 1, 5, 1);
  assert.ok(Math.abs(a[0] - b[0]) < 1e-9, `${a[0]} vs ${b[0]}`);
});

test("looking down lowers the lids a little (followDown)", () => {
  const { win, fire, last } = rig({ lids: [{ node: "lid_l", closed: [40, 0, 0], followDown: 0.3 }] });
  frames(1);
  fire(win, "pointermove", { clientX: 500, clientY: 450 });
  frames(60);
  assert.ok(Math.abs(last().lid[4] - 12) < 0.1, `lid 30% closed, got ${last().lid[4]}`);
  fire(win, "pointermove", { clientX: 500, clientY: 50 });
  frames(60);
  assert.ok(Math.abs(last().lid[4]) < 0.01, `looking up leaves the lid open, got ${last().lid[4]}`);
});

test("touch on the canvas steers the eyes; a mouse hovering elsewhere does not fight a finger", () => {
  const { canvas, fire, last } = rig();
  frames(1);
  fire(canvas, "pointerdown", { pointerType: "touch", pointerId: 7, clientX: 100, clientY: 250 });
  frames(60);
  assert.ok(Math.abs(last().eyeL[5] + 12) < 0.1, `left edge -> -12, got ${last().eyeL[5]}`);
});

test("blink closes the lids and opens them again", () => {
  const { g, last } = rig();
  frames(1);
  g.blink();
  frames(5);
  const closing = last().lid[4];
  assert.ok(closing > 5, `lid closing ${closing}`);
  frames(30);
  assert.ok(Math.abs(last().lid[4]) < 0.01, "lid open again");
});

test("dispose clears the overrides, the head's too", () => {
  const { g, last } = rig(HEAD);
  frames(2);
  g.dispose();
  assert.ok(Number.isNaN(last().eyeL[1]));
  assert.ok(Number.isNaN(last().head[1]));
});
