/**
 * Pose math for `@motion-sdk/core/xr`, kept free of browser APIs so it is
 * unit tested in Node (`npm run test:xr -w @motion-sdk/core`).
 */

/** Floats per transform override record (same as `OVERRIDE_LEN`). */
const LEN = 10;

/**
 * Euler XYZ angles in degrees (the scene's rotation convention, Three.js
 * order `'XYZ'`) for the unit quaternion `x, y, z, w`.
 */
export function quatToEulerXYZ(x: number, y: number, z: number, w: number, out: number[] = [0, 0, 0]): number[] {
  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - z * w);
  const m13 = 2 * (x * z + y * w);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - x * w);
  const m32 = 2 * (y * z + x * w);
  const m33 = 1 - 2 * (x * x + y * y);
  const deg = 180 / Math.PI;
  const s = Math.min(1, Math.max(-1, m13));
  out[1] = Math.asin(s) * deg;
  if (Math.abs(s) < 0.9999999) {
    out[0] = Math.atan2(-m23, m33) * deg;
    out[2] = Math.atan2(-m12, m11) * deg;
  } else {
    out[0] = Math.atan2(m32, m22) * deg;
    out[2] = 0;
  }
  return out;
}

const euler = [0, 0, 0];

/** Pose-like input: `XRRigidTransform` has this shape. */
export interface PoseLike {
  position: { x: number; y: number; z: number };
  orientation: { x: number; y: number; z: number; w: number };
}

/**
 * Write override record `slot` of `records`: node `node` at `pose`,
 * uniformly scaled by `scale`. Returns the next slot.
 */
export function writePose(records: Float32Array, slot: number, node: number, pose: PoseLike, scale = 1): number {
  const o = slot * LEN;
  const { position: p, orientation: q } = pose;
  quatToEulerXYZ(q.x, q.y, q.z, q.w, euler);
  records[o] = node;
  records[o + 1] = p.x;
  records[o + 2] = p.y;
  records[o + 3] = p.z;
  records[o + 4] = euler[0];
  records[o + 5] = euler[1];
  records[o + 6] = euler[2];
  records[o + 7] = scale;
  records[o + 8] = scale;
  records[o + 9] = scale;
  return slot + 1;
}

/** Write a record that clears `node`'s override (NaN position). */
export function writeClear(records: Float32Array, slot: number, node: number): number {
  const o = slot * LEN;
  records.fill(0, o, o + LEN);
  records[o] = node;
  records[o + 1] = NaN;
  return slot + 1;
}
