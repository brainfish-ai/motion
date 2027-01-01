// Vector and orientation helpers. Rotations are XYZ Euler degrees, as the engine applies them.

import type { Vec3 } from "../../src/engine/types.ts";
import { cylinder, type Kit, mesh, round } from "../storybook/kit.ts";

export const DEG = Math.PI / 180;

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t));
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The rotation that turns local +Y onto `direction`. */
export function aim(direction: Vec3): Vec3 {
  const d = normalize(direction);
  return [round(Math.atan2(d[2], d[1]) / DEG, 3), 0, round(Math.asin(-d[0]) / DEG, 3)];
}

/** The rotation that turns local +Y onto `up` and local +Z as close to `front` as it can. */
export function orient(up: Vec3, front: Vec3): Vec3 {
  const y = normalize(up);
  const z = normalize(sub(front, scale(y, dot(front, y))));
  const x = cross(y, z);
  const pitch = Math.asin(Math.max(-1, Math.min(1, z[0])));
  const [roll, yaw] =
    Math.abs(z[0]) < 0.99999
      ? [Math.atan2(-z[1], z[2]), Math.atan2(-y[0], x[0])]
      : [Math.atan2(y[2], y[1]), 0];
  return [round(roll / DEG, 3), round(pitch / DEG, 3), round(yaw / DEG, 3)];
}

/** A round bar from `a` to `b`. */
export function strut(k: Kit, id: string, material: string, a: Vec3, b: Vec3, radius: number, parent: string) {
  return mesh(k, id, material, cylinder(radius, length(sub(b, a))), { at: mix(a, b, 0.5), turn: aim(sub(b, a)), parent });
}

/** A point on the circle of `radius` in the XY plane, `degrees` anticlockwise from +x. */
export const polar = (radius: number, degrees: number, z = 0): Vec3 => [
  radius * Math.cos(degrees * DEG),
  radius * Math.sin(degrees * DEG),
  z,
];
