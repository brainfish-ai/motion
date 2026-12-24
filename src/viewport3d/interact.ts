// Picking, outlines and gizmo drags for the live viewport.

import { xformDir } from "@motion-sdk/scene/model";
import type { Command, SceneDocument, SceneObject, Vec3 } from "../engine/types";
import { cross, dot, hitBox, isShown, project, ray, sub, worldMatrix, worldPoint, type View } from "./camera";
import { geometryOf } from "./compile";
import { extent } from "./geometry";

/** World-space bounds of an object's drawn geometry, SVG, or text. */
export function worldBounds(doc: SceneDocument, object: SceneObject): { min: Vec3; max: Vec3; corners: Vec3[] } | null {
  const shape = geometryOf(object);
  let lo: Vec3;
  let hi: Vec3;
  if (shape) {
    [lo, hi] = extent(shape);
  } else if (object.svg) {
    const w = object.svg.width ?? 2;
    const h = w;
    lo = [-w / 2, -h / 2, -0.02];
    hi = [w / 2, h / 2, 0.02];
  } else if (object.text) {
    const size = object.text.size ?? 0.5;
    const w = object.text.max_width ?? Math.max(1, object.text.content.length) * size * 0.55;
    const d = (object.text.depth ?? 0.04) / 2;
    lo = [-w / 2, -size * 0.75, -d];
    hi = [w / 2, size * 0.75, d];
  } else {
    return null;
  }
  const corners: Vec3[] = [];
  for (let i = 0; i < 8; i++) {
    const local: Vec3 = [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
    corners.push(worldPoint(doc, object, local));
  }
  const min = [0, 1, 2].map((a) => Math.min(...corners.map((c) => c[a]))) as Vec3;
  const max = [0, 1, 2].map((a) => Math.max(...corners.map((c) => c[a]))) as Vec3;
  return { min, max, corners };
}

/** The front-most shown, unlocked-or-locked mesh under a viewport pixel. Floors are backdrop. */
export function pick(doc: SceneDocument, view: View, x: number, y: number): string | null {
  const { origin, direction } = ray(view, x, y);
  let best: { id: string; at: number; size: number } | null = null;
  for (const object of doc.objects) {
    if (object.kind === "floor" || !isShown(doc, object)) continue;
    const bounds = worldBounds(doc, object);
    if (!bounds) continue;
    const at = hitBox(origin, direction, bounds.min, bounds.max);
    if (at === null) continue;
    const size = sub(bounds.max, bounds.min).reduce((s, v) => s * Math.max(v, 1e-3), 1);
    // A part resting inside a bigger box wins when the two hits are close.
    if (!best || at < best.at - 0.05 || (at < best.at + 0.05 && size < best.size)) best = { id: object.id, at, size };
  }
  return best?.id ?? null;
}

export interface Outline {
  left: number;
  top: number;
  width: number;
  height: number;
  centre: [number, number];
}

export function outline(doc: SceneDocument, view: View, object: SceneObject): Outline | null {
  const bounds = worldBounds(doc, object);
  if (!bounds) {
    const at = object.light ? project(view, worldPoint(doc, object)) : null;
    return at ? { left: at[0] - 12, top: at[1] - 12, width: 24, height: 24, centre: at } : null;
  }
  const points = bounds.corners.map((c) => project(view, c));
  if (points.some((p) => p === null)) return null;
  const xs = points.map((p) => p![0]);
  const ys = points.map((p) => p![1]);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const centre = project(view, bounds.min.map((v, i) => (v + bounds.max[i]) / 2) as Vec3);
  if (!centre) return null;
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top, centre };
}

/** A world-space offset expressed in the object's parent's coordinates. */
function toParent(doc: SceneDocument, object: SceneObject, delta: Vec3): Vec3 {
  const parent = object.parent ? doc.objects.find((o) => o.id === object.parent) : undefined;
  if (!parent) return delta;
  const m = worldMatrix(doc, parent);
  const [a, b, c] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((axis) => xformDir(m, axis));
  const det = dot(a, cross(b, c));
  if (Math.abs(det) < 1e-9) return delta;
  return [dot(delta, cross(b, c)) / det, dot(a, cross(delta, c)) / det, dot(a, cross(b, delta)) / det];
}

const round = (v: number) => Math.round(v * 1000) / 1000;

export type DragTool = "move" | "rotate" | "scale";

/**
 * The commands for a pointer drag of `dx`,`dy` pixels that started on `start`, the object as
 * it was evaluated at `frame`. Properties that are animated get a key at that frame instead.
 */
export function dragCommands(
  doc: SceneDocument,
  view: View,
  start: SceneObject,
  tool: DragTool,
  dx: number,
  dy: number,
  frame: number,
): Command[] {
  const keyed = (property: string) =>
    doc.timeline.tracks.some((t) => t.object === start.id && t.property === property);
  const key = (property: string, value: number): Command => ({
    type: "SetKeyframe",
    object_id: start.id,
    property,
    frame,
    value,
  });
  const t = start.transform;
  if (tool === "rotate") {
    const y = round(t.rotation[1] + dx * 0.7);
    if (keyed("rot.y")) return [key("rot.y", y)];
    return [{ type: "SetTransform", object: start.id, rotation: [t.rotation[0], y, t.rotation[2]] }];
  }
  if (tool === "scale") {
    const factor = Math.max(0.05, 1 + (dx - dy) / 160);
    const scaled = t.scale.map((v) => round(Math.min(20, Math.max(0.01, v * factor)))) as Vec3;
    if (keyed("scale")) return [key("scale", scaled[0])];
    return [{ type: "SetTransform", object: start.id, scale: scaled }];
  }
  const origin = worldPoint(doc, start);
  const toCamera = sub(origin, view.position);
  const depth = Math.hypot(...toCamera);
  const perPixel = (2 * depth * Math.tan((view.fov * Math.PI) / 360)) / view.height;
  const forward = sub(view.target, view.position);
  const side = cross(forward, [0, 1, 0]);
  const sideLength = Math.hypot(...side) || 1;
  const right = side.map((v) => v / sideLength) as Vec3;
  const up0 = cross(right, forward);
  const upLength = Math.hypot(...up0) || 1;
  const up = up0.map((v) => v / upLength) as Vec3;
  const world = right.map((r, i) => r * dx * perPixel - up[i] * dy * perPixel) as Vec3;
  const local = toParent(doc, start, world);
  const next = t.position.map((v, i) => round(Math.min(100, Math.max(-100, v + local[i])))) as Vec3;
  const axes = ["pos.x", "pos.y", "pos.z"];
  if (axes.some(keyed)) {
    return axes.map((property, i) => key(property, next[i]));
  }
  if (start.light) return [{ type: "MoveLight", light: start.id, position: next }];
  return [{ type: "SetTransform", object: start.id, position: next }];
}
