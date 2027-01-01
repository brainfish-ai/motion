// Act 1: a macro study on the canyon floor. The automaton crouches on four spider legs and
// turns an ochre stone over in its claw, framed low at 78mm across wind-worn gravel and
// displaced sedimentary cliff walls.

import type { ScatterItem, Vec3 } from "../../../src/engine/types.ts";
import { group, type Kit, seeded } from "../../storybook/kit.ts";
import { M } from "../materials.ts";
import { claw, spiderLeg } from "../parts/limbs.ts";
import { type Act, scatter, terrain } from "./act.ts";

const CORE: Vec3 = [0, 0.86, 0];

/** A point `depth` metres along the camera's line of sight and `across` to its right. */
const view = (depth: number, across: number): Vec3 => [2.2 - 0.42 * depth + 0.91 * across, 0, 4.9 - 0.91 * depth - 0.42 * across];

export function canyon(k: Kit, id: string): Act {
  group(k, id, { name: "Act_1_Canyon" });
  const ground = terrain(
    k,
    "canyon_floor",
    M.canyonSand,
    { size: [48, 44], segments: 180, noise: { amplitude: 0.085, scale: 1.5, seed: 3, warp: 0.55 } },
    [0, -0.02, -10],
    id,
  );
  const foot = (x: number, z: number): Vec3 => [x, ground(x, z), z];
  const facing: Vec3 = [0.42, 0.04, 1];
  spiderLeg(k, "leg_front_left", id, [-0.33, 0.68, 0.24], [-0.8, 1.02, 0.42], foot(-0.9, 0.7), facing);
  spiderLeg(k, "leg_back_left", id, [-0.36, 0.72, -0.16], [-0.86, 1.2, -0.4], foot(-1.2, -0.56), facing);
  spiderLeg(k, "leg_back_right", id, [0.36, 0.72, -0.18], [0.9, 1.18, -0.46], foot(1.22, -0.55), facing);
  spiderLeg(k, "leg_front_right", id, [0.37, 0.7, 0.1], [0.86, 0.94, 0.12], foot(1.02, 0.32), facing);
  claw(k, "claw", id, [0.12, 0.53, 0.24], [0.6, 0.38, 0.48], [0.4, 0.56, 0.82]);

  const random = seeded(19);

  // Foreground and midground boulders (displaced rock meshes).
  const bouldersLight: ScatterItem[] = [];
  const bouldersDark: ScatterItem[] = [];
  const boulderSpots: [number, number, number, number, number][] = [
    [6.3, -1.85, 0.88, 0.58, 0.74],
    [6.9, 2.05, 0.95, 1.05, 0.78],
    [8.2, -1.35, 1.05, 0.54, 0.86],
    [8.6, 1.1, 0.82, 0.48, 0.72],
    [10.4, -3.1, 1.65, 1.32, 1.4],
    [10.9, 3.05, 1.55, 1.15, 1.3],
    [12.6, 0.25, 1.2, 0.62, 1.08],
    [14.8, -4.6, 2.2, 1.65, 1.75],
    [15.4, 4.8, 2.45, 1.92, 1.9],
    [17.2, -1.0, 1.8, 0.9, 1.55],
  ];
  boulderSpots.forEach(([depth, across, sx, sy, sz], i) => {
    const [x, , z] = view(depth, across);
    const y = ground(x, z) + sy * 0.12;
    const item: ScatterItem = [x, y, z, (random() - 0.5) * 14, i * 47, (random() - 0.5) * 12, sx, sy, sz, 40 + i];
    (i % 2 ? bouldersDark : bouldersLight).push(item);
  });
  scatter(k, "boulders_light", M.sandstone, "rock", bouldersLight, id);
  scatter(k, "boulders_dark", M.sandstoneDark, "rock", bouldersDark, id);

  // Scatter 1,800+ pebbles, grit, and rubble in two tonal groups around the legs and foreground bokeh plane.
  const pebblesWarm: ScatterItem[] = [];
  const pebblesDark: ScatterItem[] = [];
  for (let i = 0; i < 1850; i++) {
    const inBokeh = i < 160;
    const depth = inBokeh ? 1.0 + random() * 2.1 : 2.6 + Math.pow(random(), 0.78) * 11.5;
    const spread = inBokeh ? 1.8 : 2.4 + depth * 0.55;
    const across = (random() - 0.5) * spread * 2;
    const [x, , z] = view(depth, across);
    // Keep immediate claw grip clear while packing gravel right around the feet.
    const dist = Math.hypot(x, z);
    const s = inBokeh
      ? 0.022 + random() * random() * 0.055
      : dist < 2.2
        ? 0.016 + Math.pow(random(), 2.2) * 0.085
        : 0.028 + Math.pow(random(), 1.9) * 0.15;
    const y = ground(x, z) + s * 0.16;
    const item: ScatterItem = [
      x,
      y,
      z,
      (random() - 0.5) * 28,
      random() * 360,
      (random() - 0.5) * 28,
      s * (1.1 + random() * 0.7),
      s * (0.45 + random() * 0.5),
      s * (0.9 + random() * 0.55),
      i,
    ];
    (i % 3 === 0 ? pebblesDark : pebblesWarm).push(item);
  }
  scatter(k, "canyon_pebbles_warm", M.sandstone, "pebble", pebblesWarm, id);
  scatter(k, "canyon_pebbles_dark", M.sandstoneDark, "pebble", pebblesDark, id);

  // Displaced sedimentary canyon cliff walls / spires (no rectangular stacked boxes).
  const cragsMain: ScatterItem[] = [];
  const cragsRim: ScatterItem[] = [];
  const cragSpecs: [number, number, number, number][] = [
    [19, -7.8, 5.2, 5.6],
    [25, -3.5, 4.4, 3.6],
    [30, 1.4, 5.6, 4.2],
    [21, 7.6, 4.8, 5.8],
    [34, -12.5, 8.2, 7.8],
    [36, 12.2, 9.0, 6.8],
    [27, -10.2, 6.0, 6.2],
    [28, 9.4, 6.2, 5.9],
    [40, -2.2, 7.5, 5.1],
    [41, 5.5, 6.8, 5.4],
  ];
  cragSpecs.forEach(([depth, across, width, height], i) => {
    const [x, , z] = view(depth, across);
    const y = ground(x, z) - 0.55;
    const item: ScatterItem = [x, y, z, (random() - 0.5) * 5, i * 37, (random() - 0.5) * 4, width, height, width * 0.88, 100 + i];
    (i % 3 === 0 ? cragsRim : cragsMain).push(item);
  });
  scatter(k, "canyon_crags_main", M.crag, "strata", cragsMain, id);
  scatter(k, "canyon_crags_dark", M.sandstoneDark, "strata", cragsRim, id);

  return {
    name: "canyon",
    // Low 75mm macro framing with shallow DOF and foreground gravel bokeh.
    camera: { from: [2.55, 1.0, 5.75], to: [2.25, 0.94, 5.3], target: [0.06, 0.62, 0.14], focal: 75, aperture: 2 },
    core: { from: CORE, to: CORE, turn: [0, -12, 0], turnTo: [0, 10, 0] },
    key: { at: [-6.5, 2.2, 2.0], kelvin: 3700, intensity: 3.1 },
    lamps: [
      { id: "canyon_rim", name: "Canyon_Rim", kind: "directional", at: [2.8, 2.6, -4.5], kelvin: 3300, intensity: 0.95 },
      { id: "canyon_iris", name: "Iris_Spill", kind: "point", at: [0.18, 0.84, 0.68], color: "#ff9a2e", kelvin: 2400, intensity: 0.08 },
    ],
    sky: {
      zenith: "#22539e",
      horizon: "#f0ad72",
      ground: "#4e3020",
      haze: 0.36,
      sun: { azimuth: -72, elevation: 18, color: "#ffd29a", size: 2.2, glow: 1.2, intensity: 4.5 },
    },
    haze: { color: "#e6b685", density: 0.0042 },
    puffs: [
      { center: [-1.2, 0.28, 0.6], radii: [1.8, 0.35, 1.3], color: [0.92, 0.72, 0.52], density: 0.22, anisotropy: 0.68, noise: 0.85, noise_scale: 1.8, falloff: 2.2 },
      { center: [2.8, 1.1, -6.5], radii: [4.2, 1.2, 2.8], color: [0.96, 0.76, 0.56], density: 0.14, anisotropy: 0.72, noise: 0.75, noise_scale: 0.7, falloff: 2.0 },
    ],
    film: { aperture: 0.048, focus: [0.22, 0.78, 0.50] },
  };
}
