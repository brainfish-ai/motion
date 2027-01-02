// Move, rotate and scale handles for the selected object: where they are drawn and
// what a drag on one does. All maths, no DOM.

import { xformDir, xformPoint, type M4 } from "@motion-sdk/scene/model";
import { POSITION_LIMIT, SCALE_MAX, SCALE_MIN } from "../../engine/apply";
import type { Command, SceneDocument, SceneObject, Vec3 } from "../../engine/types";
import { add, cross, dot, length, normalize, project, ray, rotationXYZ, scale, sub, worldMatrix, type View } from "../../viewport3d/camera";
import { dragCommands, type DragTool } from "../../viewport3d/interact";
import { inverse, selectionBounds } from "./pick";

export type Axis = 0 | 1 | 2;
export const AXIS_NAMES = ["X", "Y", "Z"] as const;

/** `axis` is the direction of an arrow or ring, and the normal of a plane handle. */
export type Handle = { kind: "axis" | "plane" | "ring"; axis: Axis } | { kind: "free" };

export const SNAP = { move: 0.1, rotate: 15, scale: 0.1 };
const LENGTH_PX = 74;
const RING_POINTS = 64;

export interface Gizmo {
  tool: DragTool;
  /** World point the handles are drawn around, and arrows are measured from. */
  origin: Vec3;
  /** World length of an arm, sized to stay the same on screen. */
  size: number;
  axes: [Vec3, Vec3, Vec3];
}

const UNIT: [Vec3, Vec3, Vec3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

const parentMatrix = (doc: SceneDocument, object: SceneObject): M4 | null => {
  const parent = object.parent ? doc.objects.find((o) => o.id === object.parent) : undefined;
  return parent ? worldMatrix(doc, parent) : null;
};

const forwardOf = (view: View) => normalize(sub(view.target, view.position));

function armLength(view: View, at: Vec3): number | null {
  if (view.projection === "orthographic") return (LENGTH_PX * (view.orthoHeight ?? 4.5)) / view.height;
  const depth = dot(sub(at, view.position), forwardOf(view));
  return depth > 0.05 ? (LENGTH_PX * 2 * depth * Math.tan((view.fov * Math.PI) / 360)) / view.height : null;
}

const onScreen = (view: View, at: Vec3) => {
  const p = project(view, at);
  return !!p && p[0] >= 0 && p[1] >= 0 && p[0] <= view.width && p[1] <= view.height;
};

/**
 * Arrows sit on the object's origin unless that is out of view or away from what
 * it draws (instanced rows, whole groups); then they sit on its middle. Rings and
 * scale handles always mark the pivot.
 */
function anchorFor(doc: SceneDocument, view: View, object: SceneObject, tool: DragTool): Vec3 | null {
  const origin = xformPoint(worldMatrix(doc, object), [0, 0, 0]);
  const bounds = tool === "move" ? selectionBounds(doc, object) : null;
  if (bounds) {
    const inside = origin.every((v, i) => v >= bounds.min[i] - 0.25 && v <= bounds.max[i] + 0.25);
    if (!inside || !onScreen(view, origin)) return bounds.min.map((v, i) => (v + bounds.max[i]) / 2) as Vec3;
  }
  return origin;
}

/** Directions, in the parent's space, that each rotation angle turns about (XYZ order). */
function rotationAxes(rotation: Vec3): [Vec3, Vec3, Vec3] {
  const x = rotationXYZ([rotation[0], 0, 0]);
  const xy = rotationXYZ([rotation[0], rotation[1], 0]);
  return [UNIT[0], xformDir(x, UNIT[1]), xformDir(xy, UNIT[2])];
}

export function gizmoFor(doc: SceneDocument, view: View, object: SceneObject, tool: DragTool): Gizmo | null {
  const origin = anchorFor(doc, view, object, tool);
  const size = origin && armLength(view, origin);
  if (!origin || !size) return null;
  let axes = UNIT;
  if (tool === "scale") {
    const world = worldMatrix(doc, object);
    axes = UNIT.map((a) => normalize(xformDir(world, a))) as Gizmo["axes"];
  } else if (tool === "rotate") {
    const parent = parentMatrix(doc, object);
    axes = rotationAxes(object.transform.rotation).map((a) => normalize(parent ? xformDir(parent, a) : a)) as Gizmo["axes"];
  }
  return { tool, origin, size, axes };
}

type P = [number, number];

export interface Shape {
  handle: Handle;
  /** Screen polylines; planes and arrow heads are closed and filled. */
  line: P[];
  head?: P[];
  /** The part of a ring behind the object, drawn faintly and not grabbable. */
  back?: P[][];
}

const at = (g: Gizmo, axis: Vec3, k: number): Vec3 => add(g.origin, scale(axis, g.size * k));

/** Screen shapes of the handles, leaving out any seen too edge-on to use. */
export function layout(g: Gizmo, view: View): Shape[] {
  const shapes: Shape[] = [];
  const origin = project(view, g.origin);
  if (!origin) return shapes;
  const towards = view.projection === "orthographic" ? forwardOf(view) : normalize(sub(g.origin, view.position));

  if (g.tool === "rotate") {
    for (const axis of [0, 1, 2] as const) {
      const n = g.axes[axis];
      const e1 = normalize(cross(n, Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
      const e2 = cross(n, e1);
      const front: P[][] = [[]];
      const back: P[][] = [[]];
      for (let i = 0; i <= RING_POINTS; i++) {
        const a = (i / RING_POINTS) * Math.PI * 2;
        const offset = add(scale(e1, Math.cos(a)), scale(e2, Math.sin(a)));
        const p = project(view, at(g, offset, 0.9));
        const behind = dot(offset, towards) > 0.12;
        const [into, other] = behind ? [back, front] : [front, back];
        if (other[other.length - 1].length) other.push([]);
        if (p) into[into.length - 1].push(p);
      }
      const runs = (set: P[][]) => set.filter((run) => run.length > 1);
      for (const [i, run] of runs(front).entries()) {
        shapes.push({ handle: { kind: "ring", axis }, line: run, ...(i === 0 && { back: runs(back) }) });
      }
    }
    return shapes;
  }

  if (g.tool === "move") {
    for (const axis of [0, 1, 2] as const) {
      if (Math.abs(dot(g.axes[axis], towards)) < 0.2) continue;
      const [u, v] = [g.axes[(axis + 1) % 3], g.axes[(axis + 2) % 3]];
      const corners = [[0.26, 0.26], [0.5, 0.26], [0.5, 0.5], [0.26, 0.5]].map(([a, b]) =>
        project(view, add(at(g, u, a), scale(v, g.size * b))),
      );
      if (corners.every(Boolean)) shapes.push({ handle: { kind: "plane", axis }, line: corners as P[] });
    }
  }

  for (const axis of [0, 1, 2] as const) {
    const from = project(view, at(g, g.axes[axis], 0.2));
    const tip = project(view, at(g, g.axes[axis], 1));
    if (!from || !tip) continue;
    const [dx, dy] = [tip[0] - origin[0], tip[1] - origin[1]];
    const span = Math.hypot(dx, dy);
    if (span < 14) continue;
    const [ux, uy] = [dx / span, dy / span];
    const head: P[] =
      g.tool === "move"
        ? [
            [tip[0] + ux * 11, tip[1] + uy * 11],
            [tip[0] - uy * 5.5, tip[1] + ux * 5.5],
            [tip[0] + uy * 5.5, tip[1] - ux * 5.5],
          ]
        : [
            [tip[0] - 5, tip[1] - 5],
            [tip[0] + 5, tip[1] - 5],
            [tip[0] + 5, tip[1] + 5],
            [tip[0] - 5, tip[1] + 5],
          ];
    shapes.push({ handle: { kind: "axis", axis }, line: [from, tip], head });
  }
  return shapes;
}

/** Distance along the line `origin + t * axis` to the point closest to a pixel's ray. */
function alongAxis(view: View, origin: Vec3, axis: Vec3, [x, y]: P): number | null {
  const r = ray(view, x, y);
  const w = sub(origin, r.origin);
  const b = dot(axis, r.direction);
  const d = dot(axis, w);
  const e = dot(r.direction, w);
  const denominator = 1 - b * b;
  if (denominator < 1e-6) return null;
  const t = (b * e - d) / denominator;
  return e + t * b > 0 ? t : null;
}

function onPlane(view: View, origin: Vec3, normal: Vec3, [x, y]: P): Vec3 | null {
  const r = ray(view, x, y);
  const facing = dot(r.direction, normal);
  if (Math.abs(facing) < 1e-6) return null;
  const t = dot(sub(origin, r.origin), normal) / facing;
  return t > 0 ? add(r.origin, scale(r.direction, t)) : null;
}

export interface Drag {
  /** Commands that put the object where the pointer now says. */
  to(pointer: P, snap: boolean): Command[];
}

const round = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const step = (v: number, by: number, snap: boolean) => (snap ? round(Math.round(v / by) * by) : round(v));

/**
 * A drag of `handle` that started at `start`, on `object` as evaluated at `frame`.
 * Animated properties get a key at that frame instead of a new base transform.
 */
export function startDrag(
  doc: SceneDocument,
  view: View,
  object: SceneObject,
  tool: DragTool,
  handle: Handle,
  start: P,
  frame: number,
): Drag | null {
  const g = gizmoFor(doc, view, object, tool);
  if (!g) return null;
  const from = object.transform;
  const tracked = (property: string) => doc.timeline.tracks.some((t) => t.object === object.id && t.property === property);
  const key = (property: string, value: number): Command => ({ type: "SetKeyframe", object_id: object.id, property, frame, value });

  const moved = (next: Vec3): Command[] => {
    const axes = ["pos.x", "pos.y", "pos.z"];
    if (axes.some(tracked)) return axes.map((property, i) => key(property, next[i]));
    if (object.light) return [{ type: "MoveLight", light: object.id, position: next }];
    return [{ type: "SetTransform", object: object.id, position: next }];
  };
  const turned = (next: Vec3, axis: Axis): Command[] => {
    const property = [`rot.${"xyz"[axis]}`, ...(axis === 2 ? ["rotation.z"] : [])].find(tracked);
    if (property) return [key(property, next[axis])];
    return [{ type: "SetTransform", object: object.id, rotation: next }];
  };
  const sized = (next: Vec3, axis: Axis): Command[] => {
    if (tracked("scale")) return [key("scale", next[axis])];
    const axes = ["scale.x", "scale.y", "scale.z"];
    if (axes.some(tracked)) return axes.map((property, i) => key(property, next[i]));
    return [{ type: "SetTransform", object: object.id, scale: next }];
  };

  /** A world offset applied to the position, which lives in the parent's space. */
  const offset = (delta: Vec3, snap: boolean) => {
    const parent = parentMatrix(doc, object);
    const local = parent ? (inverse(parent)?.(delta, true) ?? delta) : delta;
    return from.position.map((v, i) => {
      if (Math.abs(local[i]) < 1e-6) return v;
      return clamp(step(v + local[i], SNAP.move, snap), -POSITION_LIMIT, POSITION_LIMIT);
    }) as Vec3;
  };

  if (handle.kind === "free") {
    return {
      to(pointer, snap) {
        return dragCommands(doc, view, object, tool, pointer[0] - start[0], pointer[1] - start[1], frame).map((c) => {
          if (!snap) return c;
          if (c.type === "SetKeyframe") {
            const by = c.property.startsWith("pos.") ? SNAP.move : c.property.startsWith("rot") ? SNAP.rotate : SNAP.scale;
            return { ...c, value: step(c.value, by, true) };
          }
          if (c.type === "MoveLight") return { ...c, position: c.position.map((v) => step(v, SNAP.move, true)) as Vec3 };
          if (c.type !== "SetTransform") return c;
          return {
            ...c,
            ...(c.position && { position: c.position.map((v) => step(v, SNAP.move, true)) as Vec3 }),
            ...(c.rotation && { rotation: c.rotation.map((v) => step(v, SNAP.rotate, true)) as Vec3 }),
            ...(c.scale && { scale: c.scale.map((v) => Math.max(SCALE_MIN, step(v, SNAP.scale, true))) as Vec3 }),
          };
        });
      },
    };
  }

  const { axis } = handle;
  const direction = g.axes[axis];

  if (handle.kind === "plane") {
    const first = onPlane(view, g.origin, direction, start);
    if (!first) return null;
    return {
      to(pointer, snap) {
        const hit = onPlane(view, g.origin, direction, pointer);
        return hit ? moved(offset(sub(hit, first), snap)) : [];
      },
    };
  }

  if (handle.kind === "axis") {
    const origin = project(view, g.origin);
    const tip = project(view, add(g.origin, scale(direction, g.size)));
    if (!origin || !tip) return null;
    const span = Math.hypot(tip[0] - origin[0], tip[1] - origin[1]);
    if (span < 1) return null;
    const u: P = [(tip[0] - origin[0]) / span, (tip[1] - origin[1]) / span];
    // The pointer is held to the arrow's line on screen, then lifted back onto the axis.
    const onLine = (pixels: number): P => [
      origin[0] + u[0] * ((start[0] - origin[0]) * u[0] + (start[1] - origin[1]) * u[1] + pixels),
      origin[1] + u[1] * ((start[0] - origin[0]) * u[0] + (start[1] - origin[1]) * u[1] + pixels),
    ];
    const first = alongAxis(view, g.origin, direction, onLine(0));
    if (first === null) return null;
    return {
      to(pointer, snap) {
        const t = alongAxis(view, g.origin, direction, onLine((pointer[0] - start[0]) * u[0] + (pointer[1] - start[1]) * u[1]));
        if (t === null) return [];
        if (tool === "scale") {
          const next = [...from.scale] as Vec3;
          next[axis] = clamp(step(from.scale[axis] * (1 + (t - first) / g.size), SNAP.scale, snap), SCALE_MIN, SCALE_MAX);
          return sized(next, axis);
        }
        return moved(offset(scale(direction, t - first), snap));
      },
    };
  }

  // Ring: follow the angle of the pointer around the axis, or along the ring's
  // screen tangent when the ring is seen edge-on.
  const towards = view.projection === "orthographic" ? forwardOf(view) : normalize(sub(g.origin, view.position));
  const edgeOn = Math.abs(dot(towards, direction)) < 0.2;
  const parent = parentMatrix(doc, object);
  const mirrored = parent ? dot(cross(xformDir(parent, UNIT[0]), xformDir(parent, UNIT[1])), xformDir(parent, UNIT[2])) < 0 : false;
  let last = edgeOn ? null : onPlane(view, g.origin, direction, start);
  let tangent: P = [1, 0];
  if (edgeOn) {
    const o = project(view, g.origin);
    const a = project(view, add(g.origin, scale(normalize(cross(direction, towards)), g.size)));
    if (!o || !a) return null;
    const span = length([a[0] - o[0], a[1] - o[1], 0]) || 1;
    tangent = [(a[0] - o[0]) / span, (a[1] - o[1]) / span];
  }
  let total = 0;
  return {
    to(pointer, snap) {
      if (edgeOn) {
        total = -((pointer[0] - start[0]) * tangent[0] + (pointer[1] - start[1]) * tangent[1]) * 0.7;
      } else {
        const hit = onPlane(view, g.origin, direction, pointer);
        if (!hit || !last) return [];
        const a = sub(last, g.origin);
        const b = sub(hit, g.origin);
        total += (Math.atan2(dot(cross(a, b), direction), dot(a, b)) * 180) / Math.PI;
        last = hit;
      }
      const next = [...from.rotation] as Vec3;
      next[axis] = step(from.rotation[axis] + (mirrored ? -total : total), SNAP.rotate, snap);
      return turned(next, axis);
    },
  };
}
