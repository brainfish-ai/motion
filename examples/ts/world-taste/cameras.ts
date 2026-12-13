import type { Camera, Shot } from "@motion-sdk/scene";
import { directedShots, directorDuration, type DirectorPreset } from "@motion-sdk/scene/kits";

/**
 * Five cameras from the world-taste valley template at full xz scale.
 * Original y values are metres *above ground*; Motion uses absolute Y, so
 * we add ~3 m for the noise floor plus the listed eye height.
 */
function eye(groundApprox: number, above: number): number {
  return groundApprox + above;
}

const FLOOR = 3.2;

export const valleyPresets: DirectorPreset[] = [
  {
    name: "hero",
    camera: { position: [-28, eye(FLOOR, 1.4), -40], target: [40, eye(FLOOR, 6), 400], fov: 42 },
    to: { position: [-22, eye(FLOOR, 1.5), -34] },
  },
  {
    name: "wide",
    camera: { position: [-260, eye(FLOOR, 70), -520], target: [40, eye(FLOOR, 10), 300], fov: 38 },
    to: { position: [-200, eye(FLOOR, 75), -480] },
  },
  {
    name: "meadow",
    camera: { position: [6, eye(FLOOR, 0.55), -18], target: [30, eye(FLOOR, 1.5), 60], fov: 40 },
    to: { position: [10, eye(FLOOR, 0.6), -14] },
  },
  {
    name: "away",
    camera: { position: [40, eye(FLOOR, 2.2), 60], target: [-60, eye(FLOOR, 25), -500], fov: 44 },
    to: { position: [36, eye(FLOOR, 2.2), 52] },
  },
  {
    name: "lake",
    // Water sits at −1.2; stay a few metres above the plane.
    camera: { position: [-30, 3.5, 20], target: [80, 2, 200], fov: 40 },
    to: { position: [-30, 3.5, 30] },
  },
];

/** Directed cut list: 6–10 s holds, seed 11 (world-taste director). */
export const valleyShots: Shot[] = directedShots(valleyPresets, {
  minShot: 6,
  maxShot: 9.5,
  seed: 11,
  easing: "ease_in_out_cubic",
});

export const valleyDuration = directorDuration(valleyShots);

export const valleyCamera: Camera = {
  position: valleyPresets[0].camera.position!,
  target: valleyPresets[0].camera.target!,
  fov: 42,
  far: 4200,
};

export const meadowShots: Shot[] = [
  {
    name: "shore",
    duration: 4.5,
    camera: { position: [28, 2.4, 18], target: [8, -1.2, -12], fov: 50 },
    to: { position: [24, 2.5, 14] },
    easing: "ease_in_out_cubic",
  },
  {
    name: "low",
    duration: 4.0,
    camera: { position: [22, 0.4, 8], target: [8, -2.2, -12], fov: 48 },
  },
  {
    name: "hill",
    duration: 3.5,
    camera: { position: [-40, 14, 48], target: [8, 0, -8], fov: 42 },
    to: { position: [-32, 13, 40] },
    easing: "ease_in_out_cubic",
  },
];

export const meadowCamera: Camera = { position: [28, 2.4, 18], target: [8, -1.2, -12], fov: 50, far: 500 };

/** Hero / meadow / lake positions for tree LOD centres. */
export const valleyLodCenters: [number, number][] = [
  [-28, -40],
  [6, -18],
  [-30, 20],
  [40, 60],
  [10, 0],
];
