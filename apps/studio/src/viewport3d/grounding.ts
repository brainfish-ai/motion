// The engine leaves see-through surfaces out of its shadow map and its screen-space occlusion,
// so glass and ice would float. A soft disc under each one that rests on something grounds it.

import { xformPoint } from "@motion-sdk/scene/model";
import type { Material, SceneDocument, SceneObject, Vec3 } from "../engine/types";
import { isShown, worldMatrix } from "./camera";
import { extent } from "./geometry";

export interface ContactDisc {
  id: string;
  position: Vec3;
  diameter: number;
}

/** A body this far above a surface still counts as resting on it, in metres. */
const REST_GAP = 0.03;
/** Anything narrower is a droplet or a chip too small to ground. */
const MIN_FOOTPRINT = 0.02;

const seeThrough = (material: Material | undefined) =>
  !!material && ((material.transmission ?? 0) > 0 || (material.opacity ?? 1) < 1);

function measure(doc: SceneDocument, object: SceneObject) {
  const [low, high] = extent(object.geometry!);
  const matrix = worldMatrix(doc, object);
  const at = (x: number, y: number, z: number) => xformPoint(matrix, [x, y, z]);
  const corners = [low[0], high[0]].flatMap((x) =>
    [low[1], high[1]].flatMap((y) => [low[2], high[2]].map((z) => at(x, y, z))),
  );
  const min = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i]))) as Vec3;
  const max = [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i]))) as Vec3;
  const span = (a: Vec3, b: Vec3) => Math.hypot(b[0] - a[0], b[2] - a[2]);
  // Measured along the body's own axes, so turning it does not widen the disc.
  const footprint = Math.max(span(at(low[0], 0, 0), at(high[0], 0, 0)), span(at(0, 0, low[2]), at(0, 0, high[2])));
  return { min, max, footprint };
}

export function contactDiscs(doc: SceneDocument): ContactDisc[] {
  const meshes = doc.objects.filter((o) => o.geometry && !o.light && !o.camera && isShown(doc, o));
  const clear = (o: SceneObject) => seeThrough(doc.materials.find((m) => m.id === o.material));
  const floor = meshes.find((o) => o.kind === "floor");
  const supports = meshes.filter((o) => o !== floor && !clear(o)).map((o) => measure(doc, o));
  const discs: ContactDisc[] = [];
  for (const object of meshes) {
    if (object === floor || !clear(object)) continue;
    const { min, max, footprint } = measure(doc, object);
    if (footprint < MIN_FOOTPRINT) continue;
    const x = (min[0] + max[0]) / 2;
    const z = (min[2] + max[2]) / 2;
    const tops = supports
      .filter((s) => x >= s.min[0] && x <= s.max[0] && z >= s.min[2] && z <= s.max[2])
      .map((s) => s.max[1]);
    if (floor) tops.push(xformPoint(worldMatrix(doc, floor), [0, 0, 0])[1]);
    const under = Math.max(...tops.filter((top) => top <= min[1] + REST_GAP));
    if (!Number.isFinite(under) || min[1] - under > REST_GAP) continue;
    discs.push({ id: object.id, position: [x, under + 0.002, z], diameter: footprint * 2.4 });
  }
  return discs;
}
