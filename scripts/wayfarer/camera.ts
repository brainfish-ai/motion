// One camera across the four acts: a slow move inside each, a hard cut between them.

import type { Keyframe, Vec3 } from "../../src/engine/types.ts";
import { key, type Kit, object, track } from "../storybook/kit.ts";
import { type Act, ACT_FRAMES, FRAMES } from "./acts/act.ts";

export const CAMERA = "wayfarer_camera";

/** A key at each end of every act, holding across the cut. */
function sweep(acts: Act[], values: (act: Act) => [number, number]): Keyframe[] {
  return acts.flatMap((act, i) => {
    const [from, to] = values(act);
    const start = i * ACT_FRAMES;
    return [key(start, from), key(Math.min(FRAMES - 1, start + ACT_FRAMES - 1), to, "hold")];
  });
}

export function addCamera(k: Kit, acts: Act[]): void {
  const first = acts[0].camera;
  object(k, CAMERA, "camera", { at: first.from, name: "Wayfarer_Camera" }, {
    camera: { focal_mm: first.focal, aperture: first.aperture, iso: 100, target: first.target, near: 0.05, far: 160 },
  });
  (["x", "y", "z"] as const).forEach((axis, i) => {
    const pick = (v: Vec3) => v[i];
    track(k, CAMERA, `pos.${axis}`, sweep(acts, ({ camera }) => [pick(camera.from), pick(camera.to)]));
    track(k, CAMERA, `cam.target.${axis}`, sweep(acts, ({ camera }) => [pick(camera.target), pick(camera.targetTo ?? camera.target)]));
  });
  track(k, CAMERA, "cam.focal_mm", sweep(acts, ({ camera }) => [camera.focal, camera.focal]));
  track(k, CAMERA, "cam.aperture", sweep(acts, ({ camera }) => [camera.aperture, camera.aperture]));
}
