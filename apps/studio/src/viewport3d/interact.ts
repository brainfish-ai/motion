// Free drags for the live viewport: move, turn or size an object with one handle.

import { xformDir } from "@motion-sdk/scene/model";
import type { Command, SceneDocument, SceneObject, Vec3 } from "../engine/types";
import { cross, dot, sub, worldMatrix, worldPoint, type View } from "./camera";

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
