// Exact picking and selection bounds: every instance copy of a mesh, tested
// against its triangles, and groups bounded by what they hold.

import { box, mat4Mul, scaling, toMesh, translation, xformDir, xformPoint, type M4, type Mesh } from "@motion-sdk/scene/model";
import type { Geometry, SceneDocument, SceneObject, Vec3 } from "../../engine/types";
import { cross, dot, hitBox, isShown, project, ray, rotationXYZ, sub, worldMatrix, type View } from "../../viewport3d/camera";
import { geometryOf } from "../../viewport3d/compile";
import { extent, floorPlane, revolve } from "../../viewport3d/geometry";
import { fieldMesh } from "../../viewport3d/heightfield";
import { scatterMesh } from "../../viewport3d/scatter";

/** Round parts are tested against this many sides, close enough for a pointer. */
const SIDES = 20;
/** Objects smaller than this across can be picked from a few pixels away. */
const SMALL = 0.4;
const SLOP_PX = 5;

type Tris = Pick<Mesh, "positions" | "indices">;
type Box = [Vec3, Vec3];

const arc = (radius: number, from: number, to: number, cy: number, steps: number): [number, number][] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    return [Math.max(0, Math.cos(a) * radius), cy + Math.sin(a) * radius];
  });

function build(shape: Geometry): Tris | null {
  const q = Math.PI / 2;
  switch (shape.type) {
    case "box":
      return toMesh(box(shape.size));
    case "sphere":
      return revolve(arc(shape.radius, -q, q, 0, 12), SIDES);
    case "cylinder":
    case "cone": {
      const h = shape.height / 2;
      const top: [number, number][] = shape.type === "cone" ? [[0, h]] : [[shape.radius, h], [0, h]];
      return revolve([[0, -h], [shape.radius, -h], ...top], SIDES);
    }
    case "capsule": {
      const h = shape.length / 2;
      return revolve([...arc(shape.radius, -q, 0, -h, 6), ...arc(shape.radius, 0, q, h, 6)], SIDES);
    }
    case "torus":
      return revolve(
        Array.from({ length: 13 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2;
          return [shape.radius + Math.cos(a) * shape.tube, Math.sin(a) * shape.tube] as [number, number];
        }),
        SIDES,
      );
    case "plane":
      return floorPlane(shape.size[0], shape.size[1]);
    case "lathe":
      return revolve(shape.points, SIDES);
    case "heightfield":
      return fieldMesh(shape);
    case "scatter":
      return scatterMesh(shape.shape, shape.items);
    default:
      // Outlines and cycloramas are picked by their bounds.
      return null;
  }
}

const meshes = new Map<string, Tris | null>();

function trianglesFor(shape: Geometry): Tris | null {
  const key = JSON.stringify(shape);
  let mesh = meshes.get(key);
  if (mesh === undefined) {
    mesh = build(shape);
    if (meshes.size > 600) meshes.clear();
    meshes.set(key, mesh);
  }
  return mesh;
}

/** The object's own drawn box in its local space, or `null` when it draws nothing. */
export function localBox(object: SceneObject): Box | null {
  const shape = geometryOf(object);
  if (shape) return extent(shape);
  if (object.svg) {
    const half = (object.svg.width ?? 2) / 2;
    return [[-half, -half, -0.02], [half, half, 0.02]];
  }
  if (object.text) {
    const size = object.text.size ?? 0.5;
    const half = (object.text.max_width ?? Math.max(1, object.text.content.length) * size * 0.55) / 2;
    const depth = (object.text.depth ?? 0.04) / 2;
    return [[-half, -size * 0.75, -depth], [half, size * 0.75, depth]];
  }
  return null;
}

/** World matrices of every copy the object draws. */
export function copies(doc: SceneDocument, object: SceneObject): M4[] {
  const world = worldMatrix(doc, object);
  if (!object.instances?.length) return [world];
  return object.instances.map((i) =>
    mat4Mul(world, mat4Mul(translation(i.position), mat4Mul(rotationXYZ(i.rotation ?? [0, 0, 0]), scaling(i.scale ?? [1, 1, 1])))),
  );
}

const corners = ([lo, hi]: Box): Vec3[] =>
  Array.from({ length: 8 }, (_, i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]] as Vec3);

export function descendants(doc: SceneDocument, id: string): SceneObject[] {
  const ids = new Set([id]);
  const found: SceneObject[] = [];
  for (let grew = true; grew; ) {
    grew = false;
    for (const o of doc.objects) {
      if (ids.has(o.id) || !o.parent || !ids.has(o.parent)) continue;
      ids.add(o.id);
      found.push(o);
      grew = true;
    }
  }
  return found;
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
  /** World corners of every drawn box, for a tight screen rectangle. */
  points: Vec3[];
}

/** What the object covers; a group covers its shown children. */
export function selectionBounds(doc: SceneDocument, object: SceneObject): Bounds | null {
  const own = localBox(object);
  const members = own ? [object] : descendants(doc, object.id).filter((o) => isShown(doc, o));
  const points: Vec3[] = [];
  for (const member of members) {
    const box = localBox(member);
    if (!box) continue;
    const local = corners(box);
    for (const m of copies(doc, member)) for (const c of local) points.push(xformPoint(m, c));
  }
  if (!points.length) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let a = 0; a < 3; a++) {
      if (p[a] < min[a]) min[a] = p[a];
      if (p[a] > max[a]) max[a] = p[a];
    }
  }
  return { min, max, points };
}

type Inverse = (p: Vec3, direction?: boolean) => Vec3;

/** Maps world space into the matrix's local space, or `null` when it is flat. */
export function inverse(m: M4): Inverse | null {
  const [a, b, c] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((axis) => xformDir(m, axis));
  const det = dot(a, cross(b, c));
  if (Math.abs(det) < 1e-12) return null;
  const rows = [cross(b, c), cross(c, a), cross(a, b)];
  return (p, direction) => {
    const q = direction ? p : sub(p, [m[12], m[13], m[14]]);
    return [dot(rows[0], q) / det, dot(rows[1], q) / det, dot(rows[2], q) / det];
  };
}

/** Nearest two-sided triangle hit along the ray. */
function hitMesh(origin: Vec3, direction: Vec3, { positions: p, indices }: Tris): number | null {
  let best: number | null = null;
  const [ox, oy, oz] = origin;
  const [dx, dy, dz] = direction;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
    const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-14) continue;
    const tx = ox - p[a], ty = oy - p[a + 1], tz = oz - p[a + 2];
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < -1e-6 || u > 1 + 1e-6) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < -1e-6 || u + v > 1 + 1e-6) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (t > 0 && (best === null || t < best)) best = t;
  }
  return best;
}

interface Target {
  id: string;
  box: Box;
  mesh: Tris | null;
  toLocal: Inverse;
  small: boolean;
}

function targets(doc: SceneDocument): Target[] {
  const out: Target[] = [];
  for (const object of doc.objects) {
    if (object.kind === "floor" || !isShown(doc, object)) continue;
    const box = localBox(object);
    if (!box) continue;
    const shape = geometryOf(object);
    const mesh = shape ? trianglesFor(shape) : null;
    const span = sub(box[1], box[0]);
    for (const m of copies(doc, object)) {
      const toLocal = inverse(m);
      if (!toLocal) continue;
      const across = Math.max(...[0, 1, 2].map((i) => span[i] * Math.hypot(m[i * 4], m[i * 4 + 1], m[i * 4 + 2])));
      out.push({ id: object.id, box, mesh, toLocal, small: across < SMALL });
    }
  }
  return out;
}

function cast(all: Target[], view: View, x: number, y: number): { target: Target; at: number } | null {
  const { origin, direction } = ray(view, x, y);
  let best: { target: Target; at: number } | null = null;
  for (const target of all) {
    const o = target.toLocal(origin);
    const d = target.toLocal(direction, true);
    // `d` is left unnormalised, so distances stay in world metres across copies.
    let at = hitBox(o, d, target.box[0], target.box[1]);
    if (at === null || (best && at >= best.at)) continue;
    if (target.mesh) at = hitMesh(o, d, target.mesh);
    if (at !== null && (!best || at < best.at)) best = { target, at };
  }
  return best;
}

/** The object drawn under a viewport pixel. Floors are backdrop. */
export function pickObject(doc: SceneDocument, view: View, x: number, y: number): string | null {
  const all = targets(doc);
  const direct = cast(all, view, x, y);
  if (direct?.target.small) return direct.target.id;
  // A ball or a strut a few pixels wide is still clickable, unless something is in front of it.
  let near: ReturnType<typeof cast> = null;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const hit = cast(all, view, x + Math.cos(a) * SLOP_PX, y + Math.sin(a) * SLOP_PX);
    if (!hit || (direct && !(hit.target.small && hit.at <= direct.at + 0.05))) continue;
    if (!near || hit.at < near.at) near = hit;
  }
  return near?.target.id ?? direct?.target.id ?? null;
}

/**
 * What an Alt or Option click selects: the group holding the hit part, or the
 * next group out when one of its groups is already selected.
 */
export function groupOf(doc: SceneDocument, hit: string, selection: string | null): string {
  const byId = new Map(doc.objects.map((o) => [o.id, o]));
  const chain: string[] = [];
  for (let o = byId.get(hit); o && o.kind !== "root" && !chain.includes(o.id); o = o.parent ? byId.get(o.parent) : undefined) {
    chain.push(o.id);
  }
  const at = selection ? chain.indexOf(selection) : -1;
  return chain[Math.min(chain.length - 1, Math.max(1, at + 1))] ?? hit;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
  centre: [number, number];
}

export function selectionRect(doc: SceneDocument, view: View, object: SceneObject): Rect | null {
  const bounds = selectionBounds(doc, object);
  if (!bounds) {
    const at = object.light ? project(view, xformPoint(worldMatrix(doc, object), [0, 0, 0])) : null;
    return at ? { left: at[0] - 12, top: at[1] - 12, width: 24, height: 24, centre: at } : null;
  }
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of bounds.points) {
    const at = project(view, p);
    if (!at) return null;
    left = Math.min(left, at[0]);
    top = Math.min(top, at[1]);
    right = Math.max(right, at[0]);
    bottom = Math.max(bottom, at[1]);
  }
  const centre = project(view, bounds.min.map((v, i) => (v + bounds.max[i]) / 2) as Vec3);
  return centre ? { left, top, width: right - left, height: bottom - top, centre } : null;
}
