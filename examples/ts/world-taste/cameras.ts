import type { Camera, Shot } from "@motion-sdk/scene";
import { directedShots, directorDuration, type DirectorPreset } from "@motion-sdk/scene/kits";
import { valleyHeightAt, VALLEY } from "./land.ts";

/**
 * Five cameras from the world-taste valley template at full xz scale.
 * Original y values are metres *above ground* (or water); seat them on the
 * Motion terrain heightfield so hero/meadow shots clear the floor mesh.
 */
function eye(x: number, z: number, above: number, overWater = false): number {
  const ground = valleyHeightAt(x, z);
  const base = overWater ? Math.max(ground, VALLEY.lake.level) : ground;
  return base + above;
}

export const valleyPresets: DirectorPreset[] = [
  {
    name: "hero",
    camera: {
      position: [-28, eye(-28, -40, 1.4), -40],
      target: [40, eye(40, 400, 6), 400],
      fov: 42,
    },
    to: { position: [-22, eye(-22, -34, 1.5), -34] },
  },
  {
    name: "wide",
    camera: {
      position: [-260, eye(-260, -520, 70), -520],
      target: [40, eye(40, 300, 10), 300],
      fov: 38,
    },
    to: { position: [-200, eye(-200, -480, 75), -480] },
  },
  {
    name: "meadow",
    camera: {
      position: [6, eye(6, -18, 0.55), -18],
      target: [30, eye(30, 60, 1.5), 60],
      fov: 40,
    },
    to: { position: [10, eye(10, -14, 0.6), -14] },
  },
  {
    name: "away",
    camera: {
      position: [40, eye(40, 60, 2.2), 60],
      target: [-60, eye(-60, -500, 25), -500],
      fov: 44,
    },
    to: { position: [36, eye(36, 52, 2.2), 52] },
  },
  {
    name: "lake",
    camera: {
      position: [-30, eye(-30, 20, 3.5, true), 20],
      target: [80, eye(80, 200, 2, true), 200],
      fov: 40,
    },
    to: { position: [-30, eye(-30, 30, 3.5, true), 30] },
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
  far: 6200,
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
