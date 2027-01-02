// The shape a game collides with, drawn around the selection: centred on the
// object, its size taken before the object's scale, from the mesh when not set.

import { xformPoint } from "@motion-sdk/scene/model";
import type { Components, SceneDocument, SceneObject, Vec3 } from "../../engine/types";
import { entitiesOf } from "../../play/entities";
import { project, worldMatrix, type View } from "../../viewport3d/camera";

export type Collider = NonNullable<Components["collider"]>;

/** The full extents a game reads for the object's collider, before scale. */
export function colliderSize(doc: SceneDocument, object: SceneObject): Vec3 | null {
  return object.components?.collider?.size ?? entitiesOf(doc).find((e) => e.id === object.id)?.size ?? null;
}

const circle = (radius: number, a: number, b: number, centre: Vec3 = [0, 0, 0], from = 0, to = Math.PI * 2): Vec3[] =>
  Array.from({ length: 33 }, (_, i) => {
    const t = from + ((to - from) * i) / 32;
    const p: Vec3 = [...centre];
    p[a] += Math.cos(t) * radius;
    p[b] += Math.sin(t) * radius;
    return p;
  });

/** Local-space polylines outlining a collider of `size`. */
export function colliderLines(shape: Collider["shape"], size: Vec3): Vec3[][] {
  const [x, y, z] = size.map((v) => v / 2) as Vec3;
  if (shape === "sphere") return [circle(x, 0, 1), circle(x, 2, 1), circle(x, 0, 2)];
  if (shape === "capsule") {
    const half = Math.max(0, y - x);
    const q = Math.PI;
    return [
      circle(x, 0, 2, [0, half, 0]),
      circle(x, 0, 2, [0, -half, 0]),
      circle(x, 0, 1, [0, half, 0], 0, q),
      circle(x, 0, 1, [0, -half, 0], q, q * 2),
      circle(x, 2, 1, [0, half, 0], 0, q),
      circle(x, 2, 1, [0, -half, 0], q, q * 2),
      ...[[x, 0], [-x, 0], [0, x], [0, -x]].map(([cx, cz]): Vec3[] => [[cx, half, cz], [cx, -half, cz]]),
    ];
  }
  const rect = (h: number): Vec3[] => [[-x, h, -z], [x, h, -z], [x, h, z], [-x, h, z], [-x, h, -z]];
  if (shape === "plane") return [rect(0), [[-x, 0, -z], [x, 0, z]], [[-x, 0, z], [x, 0, -z]]];
  return [rect(y), rect(-y), ...[[-x, -z], [x, -z], [x, z], [-x, z]].map(([cx, cz]): Vec3[] => [[cx, y, cz], [cx, -y, cz]])];
}

export interface ColliderOverlay {
  /** SVG path in viewport pixels. */
  path: string;
  label: string;
  /** Where the label sits: under the lowest drawn point. */
  at: [number, number] | null;
}

const metres = (v: number) => Number(v.toFixed(2)).toString();

export function colliderOverlay(doc: SceneDocument, view: View, object: SceneObject): ColliderOverlay | null {
  const collider = object.components?.collider;
  const size = collider && colliderSize(doc, object);
  if (!collider || !size) return null;
  const world = worldMatrix(doc, object);
  let path = "";
  let at: [number, number] | null = null;
  for (const line of colliderLines(collider.shape, size)) {
    let pen = "M";
    for (const local of line) {
      const p = project(view, xformPoint(world, local));
      if (!p) {
        pen = "M";
        continue;
      }
      path += `${pen}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
      pen = "L";
      if (!at || p[1] > at[1]) at = p;
    }
  }
  const shape = collider.shape[0].toUpperCase() + collider.shape.slice(1);
  const dimensions = collider.shape === "plane" ? [size[0], size[2]] : size;
  return { path, at, label: `${shape} collider · ${dimensions.map(metres).join(" × ")} m${collider.size ? "" : " from mesh"}` };
}
