/**
 * Based on world-taste by Prasenjit (@prasenx, https://x.com/prasenx) —
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak).
 */
import type { Camera, Shot } from "@motion-sdk/scene";
import { directedShots, directorDuration, type DirectorPreset } from "@motion-sdk/scene/kits";
import { surfaceAt } from "./core.ts";

/**
 * Five cameras from the world-taste valley template at exact world scale.
 * Original y values are metres above ground or water (`surfaceAt = max(heightAt, WATER.level)`).
 */
function eye(x: number, z: number, above: number): number {
  return surfaceAt(x, z) + above;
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
      position: [-30, eye(-30, 20, 3.5), 20],
      target: [80, eye(80, 200, 2), 200],
      fov: 40,
    },
    to: { position: [-30, eye(-30, 30, 3.5), 30] },
  },
];

/**
 * Exact world-taste director cut list: opens on `hero` for 4 s (matching
 * initial `director.select('hero')` before `setDirector(true)`), then plays
 * the exact mulberry32 seed-11 random cuts (minShot 6, maxShot 10):
 * away (8.13s), meadow (8.37s), lake (8.13s), hero (8.13s), away (7.80s),
 * wide (9.37s) — snapped to 30 fps boundaries (±16 ms) with all 5 presets.
 */
export const valleyShots: Shot[] = [
  {
    name: valleyPresets[0].name,
    duration: 4,
    camera: valleyPresets[0].camera,
    ...(valleyPresets[0].to ? { to: valleyPresets[0].to } : {}),
    easing: "ease_in_out_cubic",
  },
  ...directedShots(valleyPresets, {
    minShot: 6,
    maxShot: 10,
    seed: 11,
    cuts: 6,
    start: "hero",
    easing: "ease_in_out_cubic",
  }).map((s) => ({
    ...s,
    duration: Math.round((s.duration ?? 8) * 30) / 30,
  })),
];

export const valleyDuration = directorDuration(valleyShots);

export const valleyCamera: Camera = {
  position: valleyPresets[0].camera.position!,
  target: valleyPresets[0].camera.target!,
  fov: 42,
  near: 0.3,
  far: 12000,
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

/** Camera positions for world-taste tree LOD rings `[x, z, near=80, solid=250]`. */
export const valleyLodCenters: [number, number, number, number][] = [
  [-28, -40, 80, 250],
  [-260, -520, 80, 250],
  [6, -18, 80, 250],
  [40, 60, 80, 250],
  [-30, 20, 80, 250],
];
