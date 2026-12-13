import type { Camera, Shot } from "@motion-sdk/scene";
import { directedShots, directorDuration, type DirectorPreset } from "@motion-sdk/scene/kits";

/**
 * Five cameras from the world-taste valley template, scaled (~0.55×) onto
 * our land. Y is world height (floor ≈ 2–4 m, lake ≈ −1.8).
 */
export const valleyPresets: DirectorPreset[] = [
  {
    name: "hero",
    camera: { position: [-16, 3.2, -22], target: [22, 5, 180], fov: 42 },
    to: { position: [-12, 3.3, -18] },
  },
  {
    name: "wide",
    camera: { position: [-140, 48, -280], target: [22, 8, 140], fov: 38 },
    to: { position: [-110, 50, -250] },
  },
  {
    name: "meadow",
    camera: { position: [4, 2.6, -10], target: [18, 3.2, 40], fov: 40 },
    to: { position: [7, 2.7, -6] },
  },
  {
    name: "away",
    camera: { position: [24, 4.4, 40], target: [-36, 18, -240], fov: 44 },
    to: { position: [20, 4.4, 34] },
  },
  {
    name: "lake",
    camera: { position: [-18, 4.0, 16], target: [44, 1.5, 110], fov: 40 },
    to: { position: [-18, 4.0, 24] },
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
  far: 2400,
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
