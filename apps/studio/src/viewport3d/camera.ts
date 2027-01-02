// Camera maths shared by the renderer, picking and overlays.

import { eulerDeg, mat4Mul, scaling, translation, xformPoint, type M4 } from "@motion-sdk/scene/model";
import type { Projection, SceneDocument, SceneObject, Vec3 } from "../engine/types";

/** Full-frame sensor width in millimetres; the height follows the picture's shape. */
export const SENSOR_MM = 36;

/** Vertical field of view in degrees for a lens on a sensor fitted to `aspect`. */
export function verticalFov(focalMm: number, aspect: number): number {
  const height = aspect >= 1 ? SENSOR_MM / aspect : SENSOR_MM;
  return (2 * Math.atan(height / (2 * focalMm)) * 180) / Math.PI;
}

/**
 * The field of view for a viewport of `view` aspect that keeps the whole of an `output`
 * aspect frame visible, so what is framed is what exports.
 */
export function fittedFov(focalMm: number, view: number, output: number): number {
  const vertical = verticalFov(focalMm, output);
  if (view >= output) return vertical;
  const half = Math.tan((vertical * Math.PI) / 360) * (output / view);
  return (2 * Math.atan(half) * 180) / Math.PI;
}

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => scale(a, 1 / (length(a) || 1));
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** XYZ Euler degrees as the engine composes them: Rx · Ry · Rz. */
export const rotationXYZ = ([x, y, z]: Vec3): M4 => mat4Mul(eulerDeg([x, 0, 0]), mat4Mul(eulerDeg([0, y, 0]), eulerDeg([0, 0, z])));

/** The object's transform including every parent's, in document coordinates. */
export function worldMatrix(doc: SceneDocument, object: SceneObject): M4 {
  const chain: SceneObject[] = [];
  const seen = new Set<string>();
  for (let o: SceneObject | undefined = object; o && !seen.has(o.id); ) {
    seen.add(o.id);
    chain.unshift(o);
    o = o.parent ? doc.objects.find((p) => p.id === o!.parent) : undefined;
  }
  return chain.reduce<M4>(
    (m, o) =>
      mat4Mul(m, mat4Mul(translation(o.transform.position), mat4Mul(rotationXYZ(o.transform.rotation), scaling(o.transform.scale)))),
    translation([0, 0, 0]),
  );
}

export const worldPoint = (doc: SceneDocument, object: SceneObject, local: Vec3 = [0, 0, 0]): Vec3 =>
  xformPoint(worldMatrix(doc, object), local);

/** Visible only when the object and every parent are. */
export function isShown(doc: SceneDocument, object: SceneObject): boolean {
  const seen = new Set<string>();
  for (let o: SceneObject | undefined = object; o && !seen.has(o.id); ) {
    if (!o.visible) return false;
    seen.add(o.id);
    o = o.parent ? doc.objects.find((p) => p.id === o!.parent) : undefined;
  }
  return true;
}

export const activeCamera = (doc: SceneDocument) =>
  doc.objects.find((o) => o.id === doc.active_camera && o.camera) ?? doc.objects.find((o) => o.camera);

export interface Pose {
  position: Vec3;
  target: Vec3;
  focalMm: number;
  aperture: number;
  projection?: Projection;
  orthoHeight?: number;
}

/** Where the active camera is and what it looks at. */
export function cameraPose(doc: SceneDocument): Pose {
  const camera = activeCamera(doc);
  if (!camera?.camera) return { position: [0, 0.6, 2.6], target: [0, 0.35, 0], focalMm: 50, aperture: 8 };
  const position = worldPoint(doc, camera);
  let target = camera.camera.target;
  if (!target) {
    // Without a target the camera looks down its own -z, as far as the stage origin.
    const ahead = worldPoint(doc, camera, [0, 0, -1]);
    const direction = normalize(sub(ahead, position));
    target = add(position, scale(direction, Math.max(0.5, length(position))));
  }
  return {
    position,
    target,
    focalMm: camera.camera.focal_mm,
    aperture: camera.camera.aperture,
    projection: camera.camera.projection,
    orthoHeight: camera.camera.ortho_height,
  };
}

export interface View {
  position: Vec3;
  target: Vec3;
  /** Vertical, in degrees. */
  fov: number;
  width: number;
  height: number;
  projection?: Projection;
  orthoHeight?: number;
}

function basis(view: View) {
  const forward = normalize(sub(view.target, view.position));
  const side = cross(forward, [0, 1, 0]);
  const right = length(side) < 1e-6 ? ([1, 0, 0] as Vec3) : normalize(side);
  return { forward, right, up: cross(right, forward) };
}

/** A world point in viewport pixels, or `null` behind the camera. */
export function project(view: View, point: Vec3): [number, number] | null {
  const { forward, right, up } = basis(view);
  const d = sub(point, view.position);
  const depth = dot(d, forward);
  if (view.projection === "orthographic") {
    const halfH = (view.orthoHeight ?? 4.5) / 2;
    const halfW = halfH * (view.width / view.height);
    const x = dot(d, right) / halfW;
    const y = dot(d, up) / halfH;
    return [((x + 1) / 2) * view.width, ((1 - y) / 2) * view.height];
  }
  if (depth <= 0.01) return null;
  const half = Math.tan((view.fov * Math.PI) / 360);
  const x = dot(d, right) / (depth * half * (view.width / view.height));
  const y = dot(d, up) / (depth * half);
  return [((x + 1) / 2) * view.width, ((1 - y) / 2) * view.height];
}

/** The world ray through a viewport pixel. */
export function ray(view: View, px: number, py: number): { origin: Vec3; direction: Vec3 } {
  const { forward, right, up } = basis(view);
  const x = (px / view.width) * 2 - 1;
  const y = 1 - (py / view.height) * 2;
  if (view.projection === "orthographic") {
    const halfH = (view.orthoHeight ?? 4.5) / 2;
    const halfW = halfH * (view.width / view.height);
    const origin = add(view.position, add(scale(right, x * halfW), scale(up, y * halfH)));
    return { origin, direction: forward };
  }
  const half = Math.tan((view.fov * Math.PI) / 360);
  const direction = add(forward, add(scale(right, x * half * (view.width / view.height)), scale(up, y * half)));
  return { origin: view.position, direction: normalize(direction) };
}

/** Distance along the ray to an axis-aligned box, or `null` when it misses. */
export function hitBox(origin: Vec3, direction: Vec3, min: Vec3, max: Vec3): number | null {
  let near = 0;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(direction[i]) < 1e-9) {
      if (origin[i] < min[i] || origin[i] > max[i]) return null;
      continue;
    }
    let a = (min[i] - origin[i]) / direction[i];
    let b = (max[i] - origin[i]) / direction[i];
    if (a > b) [a, b] = [b, a];
    near = Math.max(near, a);
    far = Math.min(far, b);
    if (near > far) return null;
  }
  return near;
}

/** Orbit, pan and dolly the free viewport camera. */
export function orbit(pose: { position: Vec3; target: Vec3 }, yaw: number, pitch: number, dolly = 1) {
  const offset = sub(pose.position, pose.target);
  const radius = Math.max(0.05, length(offset) * dolly);
  const azimuth = Math.atan2(offset[0], offset[2]) + yaw;
  const polar = Math.min(Math.PI - 0.05, Math.max(0.05, Math.acos(offset[1] / (length(offset) || 1)) + pitch));
  const s = Math.sin(polar);
  return {
    target: pose.target,
    position: add(pose.target, [radius * s * Math.sin(azimuth), radius * Math.cos(polar), radius * s * Math.cos(azimuth)]),
  };
}

export function pan(view: View, dx: number, dy: number): { position: Vec3; target: Vec3 } {
  const { right, up } = basis(view);
  const perPixel =
    view.projection === "orthographic"
      ? (view.orthoHeight ?? 4.5) / view.height
      : (2 * length(sub(view.position, view.target)) * Math.tan((view.fov * Math.PI) / 360)) / view.height;
  const shift = add(scale(right, -dx * perPixel), scale(up, dy * perPixel));
  return { position: add(view.position, shift), target: add(view.target, shift) };
}
