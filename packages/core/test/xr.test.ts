// Pose math behind @motion-sdk/core/xr (no browser needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { quatToEulerXYZ, writeClear, writePose } from "../src/xr-math.ts";

const close = (a: number[], b: number[], eps = 1e-6) =>
  assert.ok(a.every((v, i) => Math.abs(v - b[i]) < eps), `${a} vs ${b}`);

/** Quaternion for intrinsic X, then Y, then Z rotations (Three.js 'XYZ'), degrees. */
function fromEulerXYZ(x: number, y: number, z: number): [number, number, number, number] {
  const r = Math.PI / 360;
  const [c1, c2, c3] = [Math.cos(x * r), Math.cos(y * r), Math.cos(z * r)];
  const [s1, s2, s3] = [Math.sin(x * r), Math.sin(y * r), Math.sin(z * r)];
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

test("quaternions round-trip through Euler XYZ degrees", () => {
  close(quatToEulerXYZ(0, 0, 0, 1), [0, 0, 0]);
  for (const e of [
    [90, 0, 0],
    [0, 45, 0],
    [0, 0, -30],
    [20, -35, 70],
    [-120, 10, 160],
  ]) {
    close(quatToEulerXYZ(...fromEulerXYZ(e[0], e[1], e[2])), e, 1e-4);
  }
});

test("gimbal lock keeps the full rotation in x", () => {
  const e = quatToEulerXYZ(...fromEulerXYZ(30, 90, 0));
  close([e[1], e[2]], [90, 0], 1e-3);
  assert.ok(Number.isFinite(e[0]));
});

test("pose records carry node, position, rotation and uniform scale", () => {
  const recs = new Float32Array(20);
  const q = fromEulerXYZ(0, 90, 0);
  const next = writePose(recs, 0, 7, { position: { x: 1, y: 1.5, z: -2 }, orientation: { x: q[0], y: q[1], z: q[2], w: q[3] } }, 0.01);
  assert.equal(next, 1);
  close(Array.from(recs.subarray(0, 10)), [7, 1, 1.5, -2, 0, 90, 0, 0.01, 0.01, 0.01], 1e-4);
  writeClear(recs, 1, 3);
  assert.equal(recs[10], 3);
  assert.ok(Number.isNaN(recs[11]));
});
