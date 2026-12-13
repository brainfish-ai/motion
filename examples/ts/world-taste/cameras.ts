import type { Camera, Shot } from "@motion-sdk/scene";
import { directedShots, directorDuration, type DirectorPreset } from "@motion-sdk/scene/kits";

/**
 * Five cameras from the world-taste valley template at full scale.
 * Y is metres above ground/water under that point in the original (here
 * absolute world Y with floor ≈ 3 m and lake ≈ −1.2).
 */
export const valleyPresets: DirectorPreset[] = [
  {
    name: "hero",
    camera: { position: [-28, 4.4, -40], target: [40, 9, 400], fov: 42 },
    to: { position: [-22, 4.5, -34] },
  },
  {
    name: "wide",
    camera: { position: [-260, 73, -520], target: [40, 13, 300], fov: 38 },
    to: { position: [-200, 78, -480] },
  },
  {
    name: "meadow",
    camera: { position: [6, 3.55, -18], target: [30, 4.5, 60], fov: 40 },
    to: { position: [10, 3.6, -14] },
  },
  {
    name: "away",
    camera: { position: [40, 5.2, 60], target: [-60, 28, -500], fov: 44 },
    to: { position: [36, 5.2, 52] },
  },
  {
    name: "lake",
    camera: { position: [-30, 2.3, 20], target: [80, 0.8, 200], fov: 40 },
    to: { position: [-30, 2.3, 30] },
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
