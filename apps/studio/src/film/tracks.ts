// A replay window as an ordinary document: every node and the camera keyframed,
// so the viewport renderer and the path tracer read it like any animation.

import type { CameraPose, ReplayFrame } from "@motion-sdk/game";
import type { Keyframe, SceneDocument, SceneObject, Track, Vec3 } from "../engine/types";
import { focalFor } from "../play/posed";

const STRIDE = 9;
const AXES = ["x", "y", "z"] as const;
const SAME = 1e-4;

const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** Angles kept within half a turn of the one before, so no key spins the long way. */
function unwrap(values: number[]): number[] {
  const out = values.slice(0, 1);
  for (let i = 1; i < values.length; i++) {
    out.push(values[i]! - Math.round((values[i]! - out[i - 1]!) / 360) * 360);
  }
  return out;
}

export function trackedDocument(doc: SceneDocument, frames: ReplayFrame[], cameras: CameraPose[], fps: number, aspect = 16 / 9): SceneDocument {
  const tracks: Track[] = [];
  /** Keys `values` when they change, and returns the value to rest at. */
  const key = (object: string, property: string, values: number[], held: boolean[] = []): number => {
    if (values.some((v) => Math.abs(v - values[0]!) > SAME)) {
      const keys = values.map((value, frame): Keyframe => ({ frame, value: round(value), easing: held[frame] ? "hold" : "linear" }));
      tracks.push({ id: `${object}:${property}`, object, property, label: property, keys });
    }
    return round(values[0]!);
  };

  const index = new Map(frames[0]!.ids.map((id, i) => [id, i]));
  const column = (i: number, offset: number) => frames.map((f) => f.pose[i * STRIDE + offset]!);

  const objects = doc.objects.map((object): SceneObject => {
    if (object.id === doc.active_camera && object.camera) {
      const position = AXES.map((a, k) => key(object.id, `pos.${a}`, cameras.map((c) => c.position[k]!))) as Vec3;
      const target = AXES.map((a, k) => key(object.id, `cam.target.${a}`, cameras.map((c) => c.target[k]!))) as Vec3;
      const focal = key(object.id, "cam.focal_mm", cameras.map((c) => focalFor(c.fov, aspect)));
      return { ...object, parent: null, transform: { ...object.transform, position }, camera: { ...object.camera, target, focal_mm: focal } };
    }
    const i = index.get(object.id);
    if (i === undefined) return object;
    // A node the game hides has no scale at all; it appears and vanishes in one step.
    const hidden = frames.map((_, f) => [6, 7, 8].every((o) => frames[f]!.pose[i * STRIDE + o] === 0));
    if (hidden.every(Boolean)) return { ...object, visible: false };
    const held = hidden.map((h, f) => f + 1 < hidden.length && h !== hidden[f + 1]);
    const position = AXES.map((a, k) => key(object.id, `pos.${a}`, column(i, k), held)) as Vec3;
    const rotation = AXES.map((a, k) => key(object.id, `rot.${a}`, unwrap(column(i, 3 + k)), held)) as Vec3;
    const scale = AXES.map((a, k) => key(object.id, `scale.${a}`, column(i, 6 + k), held)) as Vec3;
    return { ...object, transform: { position, rotation, scale } };
  });

  const { shots: _shots, ...rest } = doc;
  return { ...rest, objects, timeline: { fps, frames: frames.length, markers: [], tracks } };
}
