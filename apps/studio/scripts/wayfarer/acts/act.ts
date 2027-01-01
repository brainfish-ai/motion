// What each act hands to the camera, lighting and weather, plus ground shared by the acts.

import type { FilmPuff, FilmUnderwater, Geometry, Haze, ScatterItem, ScatterShape, SkyColors, Vec3 } from "../../../src/engine/types.ts";
import { fieldHeight, type Heightfield } from "../../../src/viewport3d/heightfield.ts";
import { type Kit, mesh, round } from "../../storybook/kit.ts";

export const FPS = 30;
export const ACT_FRAMES = 180;
export const FRAMES = ACT_FRAMES * 4;

export interface Lamp {
  id: string;
  name: string;
  kind: "directional" | "point" | "spot";
  at: Vec3;
  target?: Vec3;
  color?: string;
  kelvin: number;
  intensity: number;
  angle?: number;
}

export interface Act {
  name: string;
  camera: { from: Vec3; to: Vec3; target: Vec3; targetTo?: Vec3; focal: number; aperture: number };
  /** Where the shared core sits, or `null` while the act doesn't show it. */
  core: { from: Vec3; to: Vec3; turn: Vec3; turnTo?: Vec3; size?: number } | null;
  key: { at: Vec3; kelvin: number; intensity: number };
  lamps: Lamp[];
  sky: SkyColors;
  haze: Haze;
  puffs?: FilmPuff[];
  underwater?: FilmUnderwater;
  /** Path-traced lens: radius in metres and the point held sharp. */
  film: { aperture: number; focus: Vec3 };
}

/** A height field laid at `centre`, with a function for the ground level at any world x, z. */
export function terrain(
  k: Kit,
  id: string,
  material: string,
  field: Omit<Heightfield, "type">,
  centre: Vec3,
  parent: string,
  turn?: Vec3,
): (x: number, z: number) => number {
  const geometry: Geometry = { type: "heightfield", ...field };
  mesh(k, id, material, geometry, { parent, at: centre, turn });
  return (x, z) => round(centre[1] + fieldHeight(geometry as Heightfield, x - centre[0], z - centre[2]));
}

/** An irregular block of stone, `sink` of its height below `base`. */
export function rock(k: Kit, id: string, material: string, at: Vec3, size: Vec3, seed: number, parent: string, yaw = 0, sink = 0.28, soft = 0.06) {
  mesh(k, id, material, { type: "box", size, bevel: round(Math.min(...size) * soft), irregularity: 0.85, seed }, {
    parent,
    at: [at[0], at[1] + size[1] * (0.5 - sink), at[2]],
    turn: [0, yaw, 0],
  });
}

/** A merged scatter mesh holding many pebbles, rocks, strata, coral, kelp, fish, or fasteners in one object. */
export function scatter(k: Kit, id: string, material: string, shape: ScatterShape, items: ScatterItem[], parent: string) {
  if (!items.length) return;
  const packed: ScatterItem[] = items.map((it) => it.map((v, i) => (i === 9 ? Math.round(v) : round(v))) as ScatterItem);
  mesh(k, id, material, { type: "scatter", shape, items: packed }, { parent });
}
