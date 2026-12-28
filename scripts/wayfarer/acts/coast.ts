// Act 3: on stilt legs above a wet beach the automaton spreads its wings and lifts off,
// between dark columns of basalt standing in turquoise water.

import type { FilmPuff, ScatterItem, Vec3 } from "../../../src/engine/types.ts";
import { group, type Kit, key, lathe, mesh, seeded, torus, track } from "../../storybook/kit.ts";
import { M } from "../materials.ts";
import { stiltLeg } from "../parts/limbs.ts";
import { wing } from "../parts/wing.ts";
import { extrude } from "../shapes.ts";
import { type Act, ACT_FRAMES, scatter, terrain } from "./act.ts";

const CORE: Vec3 = [0, 2.16, 0];
const SEA_LEVEL = -0.14;
const SHORE = -5;

/** Tapered, weathered coastal sea stacks built from asymmetric sedimentary strata spires. */
function coastalStacks(k: Kit, parent: string) {
  const random = seeded(73);
  const dry: ScatterItem[] = [];
  const wet: ScatterItem[] = [];
  // Positioned off-center to frame the winged automaton cleanly against the open bay and sky.
  const clusters: [Vec3, number, number, number, number][] = [
    // Left eroded headland shoulder (pushed left so torso reads cleanly against the open bay)
    [[-12.6, -0.45, -13.8], 3.6, 5.4, 2.8, 18],
    [[-14.2, -0.5, -15.2], 4.4, 3.8, 3.0, -24],
    [[-10.6, -0.55, -13.0], 2.5, 2.4, 2.1, 52],
    [[-15.8, -0.55, -13.6], 3.8, 2.9, 2.6, 112],
    // Right jagged sea stack spires
    [[5.8, -0.45, -15.2], 3.2, 5.8, 2.4, -14],
    [[7.4, -0.5, -16.4], 3.8, 4.1, 2.8, 38],
    [[4.3, -0.55, -14.4], 2.1, 2.6, 1.9, -46],
    // Distant misty bay silhouettes
    [[-15.8, -0.55, -26.5], 6.8, 6.2, 4.8, 22],
    [[-12.4, -0.55, -28.0], 5.4, 4.4, 4.0, -30],
    [[11.4, -0.55, -25.0], 6.2, 5.4, 4.5, 41],
    [[14.8, -0.55, -27.5], 5.2, 3.9, 3.8, -18],
  ];
  clusters.forEach(([at, sx, sy, sz, yaw], i) => {
    const tiltX = (random() - 0.5) * 14;
    const tiltZ = (random() - 0.5) * 16;
    const item: ScatterItem = [at[0], at[1], at[2], tiltX, yaw, tiltZ, sx, sy, sz, 200 + i];
    (i % 3 === 0 ? wet : dry).push(item);
  });
  scatter(k, "coastal_stacks_basalt", M.basalt, "strata", dry, parent);
  scatter(k, "coastal_stacks_wet", M.basaltWet, "strata", wet, parent);
}

export function coast(k: Kit, id: string, start: number): Act {
  group(k, id, { name: "Act_3_Coast" });
  const rise = 0.028;
  const ground = terrain(
    k,
    "beach",
    M.beachSand,
    {
      size: [46, 27],
      segments: 200,
      slope: [0, rise],
      noise: { amplitude: 0.035, scale: 2.2, seed: 12, warp: 0.45 },
      waves: [{ angle: 84, length: 0.34, amplitude: 0.018, sharpness: 0.35 }],
    },
    [0, rise * 3, 3.5],
    id,
  );
  terrain(
    k,
    "ocean",
    M.sea,
    {
      size: [120, 70],
      segments: 220,
      noise: { amplitude: 0.025, scale: 1.4, seed: 4, warp: 0.6 },
      waves: [
        { angle: 92, length: 2.4, amplitude: 0.11, sharpness: 0.55 },
        { angle: 64, length: 0.9, amplitude: 0.045, sharpness: 0.35 },
      ],
    },
    [0, SEA_LEVEL, SHORE - 34.6],
    id,
  );
  mesh(k, "seabed", M.seabed, { type: "plane", size: [120, 66] }, { parent: id, at: [0, -1.1, -42] });

  const front: [number, number][] = [];
  const back: [number, number][] = [];
  for (let i = 0; i <= 60; i++) {
    const x = -18 + i * 0.6;
    const wash = Math.sin(x * 0.9) * 0.16 + Math.sin(x * 2.3 + 1) * 0.07;
    front.push([x, wash - 0.07 - 0.05 * Math.abs(Math.sin(x * 3.1))]);
    back.push([x, wash + 0.07 + 0.06 * Math.abs(Math.sin(x * 1.7))]);
  }
  mesh(k, "surf_line", M.foam, extrude([...front, ...back.reverse()], 0.02), {
    parent: id,
    at: [0, SEA_LEVEL + 0.035, SHORE + 0.22],
    turn: [-90, 0, 0],
  });

  const rig = `${id}_rig`;
  group(k, rig, { parent: id, name: "Stilt_Rig" });
  for (const side of [-1, 1] as const) {
    const name = side < 0 ? "left" : "right";
    const ankle: Vec3 = [side * 0.55, 0.3, 0.02];
    ankle[1] += ground(ankle[0], ankle[2]);
    stiltLeg(k, `stilt_${name}`, rig, side, [side * 0.22, 1.86, 0], [side * 0.56, 1.12, 0.22], ankle);

    const hinge = wing(k, `wing_${name}`, rig, side, [side * 0.32, 2.3, -0.2]);
    const beat = [key(start, -side * 9), key(start + 62, side * 6), key(start + 122, -side * 2), key(start + ACT_FRAMES - 1, side * 8, "hold")];
    track(k, hinge, "rot.z", beat);

    const x = side * 0.21;
    mesh(k, `nozzle_${name}`, M.gunmetal, lathe([[0.1, -0.12], [0.085, -0.04], [0.06, 0.04], [0.07, 0.09], [0, 0.09]], 32), { parent: rig, at: [x, 1.74, -0.12] });
    mesh(k, `nozzle_lip_${name}`, M.brass, torus(0.098, 0.014), { parent: rig, at: [x, 1.625, -0.12] });
    mesh(k, `nozzle_collar_${name}`, M.gold, torus(0.078, 0.011), { parent: rig, at: [x, 1.71, -0.12] });
  }

  // Scattered wet basalt cobbles along the shoreline wash.
  const rnd = seeded(61);
  const cobbles: ScatterItem[] = [];
  for (let i = 0; i < 240; i++) {
    const cx = (rnd() - 0.5) * 18;
    const cz = -4.2 + rnd() * 7.8;
    const s = 0.03 + Math.pow(rnd(), 2.2) * 0.14;
    cobbles.push([cx, ground(cx, cz) + s * 0.12, cz, (rnd() - 0.5) * 20, rnd() * 360, (rnd() - 0.5) * 20, s * 1.4, s * 0.55, s * 1.1, i]);
  }
  scatter(k, "shore_cobbles", M.basaltWet, "pebble", cobbles, id);

  // Volumetric FilmPuff plumes: luminous cores under both nozzles + billowing exhaust & ground dust wash.
  const beachY = ground(0, 0);
  const puffs: FilmPuff[] = [
    // Luminous thruster cores
    { center: [-0.21, 1.42, -0.12], radii: [0.11, 0.28, 0.11], color: [1.0, 0.85, 0.6], density: 1.6, anisotropy: 0.45, emission: [6.2, 2.5, 0.55], noise: 0.65, noise_scale: 3.4, falloff: 2.0 },
    { center: [0.21, 1.42, -0.12], radii: [0.11, 0.28, 0.11], color: [1.0, 0.85, 0.6], density: 1.6, anisotropy: 0.45, emission: [6.2, 2.5, 0.55], noise: 0.65, noise_scale: 3.4, falloff: 2.0 },
    // Mid-plume warm incandescent exhaust columns
    { center: [-0.21, 0.96, -0.12], radii: [0.22, 0.46, 0.22], color: [0.95, 0.72, 0.48], density: 0.85, anisotropy: 0.62, emission: [1.8, 0.72, 0.16], noise: 0.88, noise_scale: 2.4, falloff: 1.75 },
    { center: [0.21, 0.96, -0.12], radii: [0.22, 0.46, 0.22], color: [0.95, 0.72, 0.48], density: 0.85, anisotropy: 0.62, emission: [1.8, 0.72, 0.16], noise: 0.88, noise_scale: 2.4, falloff: 1.75 },
    // Expanding ground-wash dust/steam billows
    { center: [0.0, beachY + 0.34, -0.05], radii: [1.1, 0.36, 0.95], color: [0.9, 0.82, 0.7], density: 0.62, anisotropy: 0.68, emission: [0.22, 0.11, 0.04], noise: 0.92, noise_scale: 1.6, falloff: 1.8 },
    { center: [-0.95, beachY + 0.26, 0.18], radii: [0.92, 0.28, 0.78], color: [0.88, 0.8, 0.68], density: 0.42, anisotropy: 0.72, noise: 0.85, noise_scale: 1.8, falloff: 2.0 },
    { center: [0.95, beachY + 0.26, 0.14], radii: [0.92, 0.28, 0.78], color: [0.88, 0.8, 0.68], density: 0.42, anisotropy: 0.72, noise: 0.85, noise_scale: 1.8, falloff: 2.0 },
    { center: [0.0, beachY + 0.22, 0.78], radii: [1.45, 0.24, 0.65], color: [0.86, 0.78, 0.66], density: 0.28, anisotropy: 0.74, noise: 0.8, noise_scale: 1.5, falloff: 2.1 },
  ];

  coastalStacks(k, id);

  return {
    name: "coast",
    // Dynamic low three-quarter angle framing the wings, thruster plumes, and basalt stacks.
    camera: { from: [3.4, 0.86, 7.2], to: [2.7, 1.02, 6.6], target: [-0.08, 1.88, -0.05], focal: 32, aperture: 5.6 },
    core: { from: CORE, to: CORE, turn: [-6, 12, 0], turnTo: [6, -4, 0] },
    key: { at: [5.4, 2.2, 2.4], kelvin: 3400, intensity: 2.8 },
    lamps: [
      { id: "coast_rim", name: "Coast_Rim", kind: "directional", at: [-3.8, 2.4, -4.2], kelvin: 3000, intensity: 1.05 },
      { id: "thrust_left", name: "Thrust_Left", kind: "point", at: [-0.23, 1.25, 0.0], color: "#ff9a35", kelvin: 2200, intensity: 0.28 },
      { id: "thrust_right", name: "Thrust_Right", kind: "point", at: [0.23, 1.25, 0.0], color: "#ff9a35", kelvin: 2200, intensity: 0.28 },
    ],
    sky: {
      zenith: "#2c64b4",
      horizon: "#ffb86c",
      ground: "#33292a",
      haze: 0.34,
      sun: { azimuth: 66, elevation: 15, color: "#ffd094", size: 2.4, glow: 1.3, intensity: 4.8 },
    },
    haze: { color: "#a7b4cc", density: 0.0018 },
    puffs,
    film: { aperture: 0.01, focus: [0, 2.08, 0.35] },
  };
}
