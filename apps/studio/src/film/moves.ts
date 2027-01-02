// The trailer's camera presets, framed from the replay itself: who moves, where
// they are, and where the game was looking from.

import type { CameraPose, ReplayFrame } from "@motion-sdk/game";
import type { SceneDocument, SceneObject, Vec3 } from "../engine/types";
import { add, length, scale, sub, worldPoint } from "../viewport3d/camera";
import { ease } from "../viewport3d/timeline";
import { posedDocument } from "../play/posed";
import type { Preset } from "./shots";

export interface CameraMove {
  /** The ends of the move, which the document keeps as the shot's `camera` and `to`. */
  from: CameraPose;
  to: CameraPose;
  /** The camera of every picture. */
  follow: CameraPose[];
}

export interface Subjects {
  /** The character the camera favours. */
  hero: Vec3;
  /** The middle of everything that moves. */
  action: Vec3;
}

const STRIDE = 9;
const MOVED = 0.05;

/** The outermost of `object` and its parents that moves too: a character's body, not the scene's root. */
function carrier(byId: Map<string, SceneObject>, moving: Set<string>, object: SceneObject): string {
  let found = object.id;
  const seen = new Set<string>();
  for (let at: SceneObject | undefined = object; at && !seen.has(at.id); at = at.parent ? byId.get(at.parent) : undefined) {
    seen.add(at.id);
    if (moving.has(at.id)) found = at.id;
  }
  return found;
}

/** Ids whose pose changes over the shot, grouped by what carries them. */
function movers(doc: SceneDocument, frames: ReplayFrame[]): Map<string, string[]> {
  const byId = new Map(doc.objects.map((o) => [o.id, o]));
  const first = frames[0]!;
  const moving = new Set(
    first.ids.filter(
      (id, i) =>
        id !== doc.active_camera &&
        byId.has(id) &&
        frames.some((frame) => {
          for (let k = 0; k < STRIDE; k++) if (Math.abs(frame.pose[i * STRIDE + k]! - first.pose[i * STRIDE + k]!) > MOVED) return true;
          return false;
        }),
    ),
  );
  const groups = new Map<string, string[]>();
  for (const id of moving) {
    const root = carrier(byId, moving, byId.get(id)!);
    groups.set(root, [...(groups.get(root) ?? []), id]);
  }
  return groups;
}

/** Half a second either side at 24 fps: a camera follows a run, not each step. */
const SMOOTH_SECONDS = 0.5;

/** Where the subjects are in every picture of a shot, steadied over a moment. */
export function subjects(doc: SceneDocument, frames: ReplayFrame[]): Subjects[] {
  const groups = movers(doc, frames);
  // A character is a group of many parts; a ball and its shadow are not.
  const most = Math.max(0, ...[...groups.values()].map((ids) => ids.length));
  const cast = [...groups].filter(([, ids]) => ids.length >= Math.max(1, most * 0.6));
  const places = frames.map((frame) => {
    const posed = posedDocument(doc, frame);
    const byId = new Map(posed.objects.map((o) => [o.id, o]));
    return cast.map(([, ids]) => mean(ids.map((id) => worldPoint(posed, byId.get(id)!))));
  });
  const eye = frames[0]!.camera.position;
  const distances = (places[0] ?? []).map((at) => length(sub(at, eye)));
  const hero = distances.indexOf(Math.min(...distances));
  const raw = places.map((at, f) => ({
    hero: at[hero] ?? frames[f]!.camera.target,
    action: at.length ? mean(at) : frames[f]!.camera.target,
  }));
  const span = frames.length > 1 ? frames[1]!.time - frames[0]!.time : 1;
  const reach = Math.max(0, Math.round(SMOOTH_SECONDS / (span || 1)));
  return raw.map((_, f) => {
    const near = raw.slice(Math.max(0, f - reach), f + reach + 1);
    return { hero: mean(near.map((s) => s.hero)), action: mean(near.map((s) => s.action)) };
  });
}

/** `offset` turned about the vertical and kept at `distance` on the ground. */
function around(offset: Vec3, degrees: number, distance: number, height: number): Vec3 {
  const flat = Math.hypot(offset[0], offset[2]) || 1;
  const a = Math.atan2(offset[0] / flat, offset[2] / flat) + (degrees * Math.PI) / 180;
  return [Math.sin(a) * distance, height, Math.cos(a) * distance];
}

/** Pans just enough to hold `subject` inside the middle of the picture. */
function holding(pose: CameraPose, subject: Vec3): CameraPose {
  const { position, target } = pose;
  const heading = (p: Vec3) => Math.atan2(p[0] - position[0], p[2] - position[2]);
  const off = Math.atan2(Math.sin(heading(subject) - heading(target)), Math.cos(heading(subject) - heading(target)));
  const most = 0.65 * Math.atan(Math.tan((pose.fov * Math.PI) / 360) * (16 / 9));
  const excess = off - Math.max(-most, Math.min(most, off));
  if (!excess) return pose;
  const turned = heading(target) + excess;
  const reach = Math.hypot(target[0] - position[0], target[2] - position[2]);
  return { ...pose, target: [position[0] + Math.sin(turned) * reach, target[1], position[2] + Math.cos(turned) * reach] };
}

const between = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t));
const mean = (points: Vec3[]): Vec3 => scale(points.reduce<Vec3>(add, [0, 0, 0]), 1 / points.length);

export function cameraMove(preset: Preset, doc: SceneDocument, frames: ReplayFrame[]): CameraMove {
  const game = frames[0]!.camera;
  if (preset === "game") {
    return { from: game, to: frames[frames.length - 1]!.camera, follow: frames.map((f) => f.camera) };
  }
  const offset = sub(game.position, game.target);
  const reach = Math.hypot(offset[0], offset[2]) || length(offset) || 10;
  const rise = offset[1];
  // Characters are framed at about chest height above where their parts centre.
  const chest = (p: Vec3): Vec3 => [p[0], p[1] + 0.25, p[2]];
  /** The preset's framing of `s`, a fraction `t` of the way through. */
  const frame: Record<Exclude<Preset, "game">, (s: Subjects, t: number) => CameraPose> = {
    low: (s, t) => ({
      // About knee height, looking up at the chest.
      position: add(s.hero, around(offset, 30 - 12 * t, 5.4 - t, -Math.min(0.4, s.hero[1] / 2))),
      target: chest(s.hero),
      fov: 40,
    }),
    orbit: (s, t) => {
      const centre = between(game.target, s.action, 0.7);
      // Far and low enough that the favoured character stays in the picture.
      const behind = Math.hypot(s.hero[0] - centre[0], s.hero[2] - centre[2]) + 9;
      const radius = Math.min(reach, Math.max(reach * 0.6, behind));
      return { position: add(centre, around(offset, -22 + 40 * t, radius, rise * 0.85)), target: chest(centre), fov: game.fov };
    },
    push: (s, t) => {
      const favour = 0.25 + 0.5 * t;
      return {
        position: add(between(game.target, s.hero, favour), scale(offset, 0.72 - 0.32 * t)),
        target: between(game.target, chest(s.hero), favour),
        fov: game.fov,
      };
    },
  };
  const follow = subjects(doc, frames).map((s, i) => holding(frame[preset](s, ease("ease_in_out", frames.length > 1 ? i / (frames.length - 1) : 0)), s.hero));
  return { from: follow[0]!, to: follow[follow.length - 1]!, follow };
}

/** The camera for picture `index`. */
export function cameraAt(move: CameraMove, index: number): CameraPose {
  return move.follow[Math.min(index, move.follow.length - 1)]!;
}

/**
 * `count` pictures, every `step`th of the replay, with their cameras. The move is worked out
 * from the whole replay, so a coarser render frames the shot as the preview does.
 */
export function sampleShot(preset: Preset, doc: SceneDocument, replay: ReplayFrame[], count: number, step: number) {
  const move = cameraMove(preset, doc, replay);
  const at = Array.from({ length: count }, (_, i) => Math.min(replay.length - 1, i * step));
  return { frames: at.map((i) => replay[i]!), cameras: at.map((i) => cameraAt(move, i)) };
}
