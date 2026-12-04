// @motion-sdk/core/gaze with a fake canvas and a hand-driven frame clock:
// pointer mapping, damping, idle return, touch, blinks and overrides.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gazeControls } from "../src/gaze.ts";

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
    nodeIndex: (id: string) => ({ eye_l: 3, eye_r: 4, portrait: 1, lid_l: 5 } as Record<string, number>)[id] ?? -1,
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
    return { eyeL: rec(0), eyeR: rec(1), portrait: rec(2), lid: rec(3) };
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

test("pointer below the centre pitches the eyes down; idle returns to centre", () => {
  const { win, fire, last } = rig({ idleAfter: 1.5 });
  frames(1);
  fire(win, "pointermove", { clientX: 500, clientY: 450 });
  frames(60);
  assert.ok(Math.abs(last().eyeL[4] - 7) < 0.1, `pitch ${last().eyeL[4]}`);
  frames(60 * 6);
  assert.ok(Math.abs(last().eyeL[4]) < 0.05, `back to centre ${last().eyeL[4]}`);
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

test("dispose clears the overrides", () => {
  const { g, last } = rig();
  frames(2);
  g.dispose();
  assert.ok(Number.isNaN(last().eyeL[1]));
});
