// A game's scene organised by level: groups marked with `components.level`.

import { translation, xformPoint, type M4 } from "@motion-sdk/scene/model";
import type { Command, SceneDocument, SceneObject, Vec3 } from "../../engine/types";
import { worldMatrix } from "../../viewport3d/camera";
import { descendants, inverse } from "../viewport/pick";

export interface Level {
  object: SceneObject;
  order: number;
}

export function levelsOf(doc: SceneDocument): Level[] {
  return doc.objects
    .flatMap((object) => (object.components?.level ? [{ object, order: object.components.level.order }] : []))
    .sort((a, b) => a.order - b.order || a.object.name.localeCompare(b.object.name));
}

const rootOf = (doc: SceneDocument) => doc.objects.find((o) => o.kind === "root");

/** The nearest level group holding the object, not counting itself. */
export function levelOf(doc: SceneDocument, object: SceneObject): SceneObject | null {
  const byId = new Map(doc.objects.map((o) => [o.id, o]));
  const seen = new Set<string>();
  for (let at = object.parent; at && !seen.has(at); at = byId.get(at)?.parent ?? null) {
    seen.add(at);
    if (byId.get(at)?.components?.level) return byId.get(at)!;
  }
  return null;
}

/** Whether the object is placed directly in a level or in the scene, so it can change level as a whole. */
export function canChangeLevel(doc: SceneDocument, object: SceneObject): boolean {
  if (object.kind === "root" || object.components?.level) return false;
  const parent = doc.objects.find((o) => o.id === object.parent);
  return !parent || parent.kind === "root" || !!parent.components?.level;
}

const IDENTITY = translation([0, 0, 0]);
const round = (v: number) => Math.round(v * 1e4) / 1e4;

/** The transform that keeps an object where it is under a different parent. */
function rebase(doc: SceneDocument, object: SceneObject, parent: SceneObject | undefined): SceneObject["transform"] {
  const world = worldMatrix(doc, object);
  const into: M4 = parent ? worldMatrix(doc, parent) : IDENTITY;
  const local = inverse(into);
  if (!local) return object.transform;
  const position = local(xformPoint(world, [0, 0, 0])).map(round) as Vec3;
  const old = doc.objects.find((o) => o.id === object.parent);
  const from = old ? worldMatrix(doc, old) : IDENTITY;
  // Parents that only differ by position leave rotation and scale alone.
  if ([0, 1, 2, 4, 5, 6, 8, 9, 10].every((i) => Math.abs(from[i] - into[i]) < 1e-9)) {
    return { ...object.transform, position };
  }
  const columns = ([[world[0], world[1], world[2]], [world[4], world[5], world[6]], [world[8], world[9], world[10]]] as Vec3[]).map(
    (column) => local(column, true),
  );
  const size = columns.map((c) => Math.hypot(...c)) as Vec3;
  const [x, y, z] = columns.map((c, i) => c.map((v) => v / (size[i] || 1)) as Vec3);
  const deg = (v: number) => round((v * 180) / Math.PI);
  const pole = Math.abs(z[0]) > 0.999999;
  const rotation: Vec3 = [
    deg(pole ? Math.atan2(y[2], y[1]) : Math.atan2(-z[1], z[2])),
    deg(Math.asin(Math.max(-1, Math.min(1, z[0])))),
    deg(pole ? 0 : Math.atan2(-y[0], x[0])),
  ];
  return { position, rotation, scale: size.map(round) as Vec3 };
}

/**
 * Moves an object and everything under it into a level, or out to the scene, without
 * moving it in the world. Both commands share one undo step. Empty when nothing changes.
 */
export function moveToLevel(doc: SceneDocument, object: SceneObject, levelId: string | null): Command[] {
  const parent = levelId ? doc.objects.find((o) => o.id === levelId) : rootOf(doc);
  const parentId = parent?.id ?? null;
  if (object.parent === parentId || (levelId && !parent?.components?.level)) return [];
  const moving = [object, ...descendants(doc, object.id)];
  const ids = new Set(moving.map((o) => o.id));
  const objects = doc.objects
    .map((o, index) => ({ index, object: o }))
    .filter((entry) => ids.has(entry.object.id))
    .map(({ index, object: o }) => ({
      index,
      object: o.id === object.id ? { ...o, parent: parentId, transform: rebase(doc, object, parent) } : o,
    }));
  const tracks = doc.timeline.tracks
    .map((track, index) => ({ index, track }))
    .filter((t) => ids.has(t.track.object.split("#")[0]));
  return [
    { type: "DeleteObject", id: object.id },
    { type: "RestoreObjects", objects, tracks, active_camera: doc.active_camera ?? null },
  ];
}

/** A new, empty level after the last one. */
export function addLevel(doc: SceneDocument): { id: string; commands: Command[] } {
  const order = Math.max(0, ...levelsOf(doc).map((l) => l.order)) + 1;
  let n = order;
  while (doc.objects.some((o) => o.id === `level_${n}`)) n++;
  const id = `level_${n}`;
  return {
    id,
    commands: [
      { type: "AddObject", id, label: `Level ${order}`, parent: rootOf(doc)?.id },
      { type: "SetComponents", id, components: { level: { order } } },
    ],
  };
}
