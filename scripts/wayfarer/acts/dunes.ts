// Act 2: folded into a great wheel, the automaton rolls over golden dunes with a ring of
// planet gears in the rim, a ceramic flower at the hub and two outrigger wheels.

import type { FieldNoise, ScatterItem, Vec3, Wave } from "../../../src/engine/types.ts";
import { group, type Kit, key, lathe, mesh, seeded, sphere, torus, track } from "../../storybook/kit.ts";
import { DEG, mix, orient, polar, strut } from "../math.ts";
import { M } from "../materials.ts";
import { joint } from "../parts/limbs.ts";
import { spokedWheel } from "../parts/wheel.ts";
import { gear } from "../shapes.ts";
import { type Act, ACT_FRAMES, scatter, terrain } from "./act.ts";

const RADIUS = 0.68;
const TUBE = 0.11;
/** Axle height: the tread's lowest blocks press into the sand. */
const AXLE = RADIUS + TUBE * 1.6;
const ROLL = 0.42;
const PETAL: [number, number][] = [[0, 0], [0.032, 0.006], [0.058, 0.07], [0.106, 0.16], [0.128, 0.235], [0.121, 0.3], [0.092, 0.345], [0.048, 0.369], [0, 0.375]];

export function dunes(k: Kit, id: string, start: number): Act {
  group(k, id, { name: "Act_2_Dunes" });
  const noise: FieldNoise = { amplitude: 0.16, scale: 6, seed: 8, warp: 0.9 };
  const swell: Wave[] = [
    { angle: -116, length: 11, amplitude: 1.05, sharpness: 0.86, phase: 0.32 },
    { angle: -78, length: 4.3, amplitude: 0.2, sharpness: 0.6, phase: 0.3 },
  ];
  // Two subtle ripple sets at slightly different headings keep the sand from reading as ruled stripes.
  const ripples: Wave[] = [
    { angle: 14, length: 0.28, amplitude: 0.008, sharpness: 0.25 },
    { angle: 31, length: 0.44, amplitude: 0.005, sharpness: 0.15 },
  ];
  const probe = terrain(k, "dune_far", M.duneSand, { size: [90, 90], segments: 220, noise, waves: swell }, [0, 0, 0], id);
  const level = -probe(0, 0);
  k.objects.find((o) => o.id === "dune_far")!.transform.position = [0, level, 0];
  const ground = terrain(k, "dune_near", M.duneSand, { size: [8, 7], segments: 300, noise, waves: [...swell, ...ripples] }, [0, level + 0.016, 0.2], id);

  // Ridges standing alone on the horizon. Each is one wavelength deep, so both long edges stay buried.
  for (const [i, [z, depth, height, phase]] of [[-14, 10, 2.3, 0.08], [-25, 14, 3.9, 0.52], [-39, 18, 5.4, -0.35]].entries()) {
    const crest: Wave = { angle: -90, length: depth, amplitude: height, sharpness: 0.84, phase: 0.5 };
    const bend: FieldNoise = { amplitude: height * 0.14, scale: 7.5, seed: 21 + i, warp: 2.6 };
    terrain(k, `dune_ridge_${i}`, M.duneSand, { size: [92, depth], segments: 180, noise: bend, waves: [crest] }, [phase * 9, level + height / 2 - 0.9, z], id);
  }

  // Subtle wheel track berms trailing behind the main wheel and both outriggers.
  const random = seeded(29);
  const trackBerms: ScatterItem[] = [];
  for (let i = 0; i < 42; i++) {
    const tx = -2.6 + i * 0.068;
    const ty = ground(tx, 0.0) - 0.012;
    trackBerms.push([tx, ty, -0.14, 0, (random() - 0.5) * 14, 0, 0.085, 0.022, 0.055, i]);
    trackBerms.push([tx, ty, 0.14, 0, (random() - 0.5) * 14, 0, 0.085, 0.022, 0.055, i + 100]);
  }
  for (let i = 0; i < 24; i++) {
    const tx = -2.4 + i * 0.06;
    const yL = ground(tx, -0.12) - 0.01;
    const yR = ground(tx, 0.5) - 0.01;
    trackBerms.push([tx, yL, -0.2, 0, 12, 0, 0.06, 0.016, 0.04, 200 + i]);
    trackBerms.push([tx, yR, 0.58, 0, -12, 0, 0.06, 0.016, 0.04, 300 + i]);
  }
  scatter(k, "dune_tracks", M.canyonSand, "pebble", trackBerms, id);

  // Sparse wind-sorted desert grit across the near foreground.
  const duneGrit: ScatterItem[] = [];
  for (let i = 0; i < 260; i++) {
    const gx = (random() - 0.5) * 7.5;
    const gz = -1.6 + random() * 4.4;
    const s = 0.012 + Math.pow(random(), 2.6) * 0.042;
    duneGrit.push([gx, ground(gx, gz) + s * 0.1, gz, random() * 20, random() * 360, random() * 20, s * 1.3, s * 0.48, s, i]);
  }
  scatter(k, "dune_grit", M.sandstoneDark, "pebble", duneGrit, id);

  const rig = `${id}_rig`;
  group(k, rig, { parent: id, name: "Wheel_Rig" });
  const axle: Vec3 = [0, AXLE, 0];
  const wheel = spokedWheel(k, "wheel", { at: axle, parent: rig, radius: RADIUS, tube: TUBE, spokes: 8, treads: 26, hub: false });
  for (let i = 0; i < 8; i++) {
    const at = polar(0.44, i * 45, 0.035);
    mesh(k, `planet_${i}`, i % 2 ? M.brass : M.gold, gear(0.125, 14, 0.055, 4), { parent: wheel, at, turn: [0, 0, i * 9] });
    mesh(k, `planet_cap_${i}`, M.gunmetal, sphere(0.026), { parent: wheel, at: [at[0], at[1], 0.07] });
  }
  mesh(k, "sun_gear", M.bronze, gear(0.33, 34, 0.05, 6), { parent: wheel, at: [0, 0, 0.0] });
  strut(k, "axle", M.gunmetal, [0, 0, -0.24], [0, 0, 0.14], 0.075, wheel);
  for (let i = 0; i < 5; i++) {
    const angle = 90 + i * 72;
    const lift = 20 * DEG;
    const out: Vec3 = [Math.cos(angle * DEG) * Math.cos(lift), Math.sin(angle * DEG) * Math.cos(lift), Math.sin(lift)];
    // A revolved petal outline pressed flat: it domes like a porcelain spoon and catches a highlight.
    mesh(k, `petal_${i}`, M.ceramic, lathe(PETAL, 40), {
      parent: wheel,
      at: polar(0.075, angle, 0.14),
      turn: orient(out, [0, 0, 1]),
      size: [1, 1, 0.3],
    });
  }
  const forward: Vec3 = [90, 0, 0];
  mesh(k, "hub_dome", M.gold, lathe([[0.135, 0], [0.128, 0.05], [0.095, 0.095], [0.05, 0.122], [0, 0.13]], 48), { parent: wheel, at: [0, 0, 0.14], turn: forward });
  mesh(k, "hub_collar", M.brass, torus(0.14, 0.022), { parent: wheel, at: [0, 0, 0.175], turn: forward });
  mesh(k, "hub_ember", M.ember, torus(0.072, 0.01), { parent: wheel, at: [0, 0, 0.268], turn: forward });
  mesh(k, "hub_eye", M.iris, sphere(0.038), { parent: wheel, at: [0, 0, 0.262] });

  for (const side of [-1, 1]) {
    const name = side < 0 ? "left" : "right";
    const root: Vec3 = [side * 0.1, AXLE, -0.2];
    const elbow: Vec3 = [side * 0.94, AXLE - 0.04, side < 0 ? -0.34 : -0.08];
    const centre: Vec3 = [side * 1.22, 0.235, side < 0 ? -0.12 : 0.5];
    centre[1] += ground(centre[0], centre[2]);
    strut(k, `outrigger_${name}_arm`, M.steel, root, elbow, 0.032, rig);
    strut(k, `outrigger_${name}_arm_shell`, M.ceramic, mix(root, elbow, 0.3), mix(root, elbow, 0.82), 0.058, rig);
    strut(k, `outrigger_${name}_leg`, M.steel, elbow, centre, 0.028, rig);
    strut(k, `outrigger_${name}_leg_sleeve`, M.brass, mix(elbow, centre, 0.2), mix(elbow, centre, 0.62), 0.048, rig);
    joint(k, `outrigger_${name}`, rig, elbow, 0.11, [side * 0.25, 0, 1]);
    spokedWheel(k, `outrigger_${name}_wheel`, { at: centre, turn: [0, side * 14, 0], parent: rig, radius: 0.18, tube: 0.058, spokes: 5 });
  }

  const end = start + ACT_FRAMES - 1;
  const degrees = ROLL / AXLE / DEG;
  track(k, rig, "pos.x", [key(start, -ROLL, "linear"), key(end, ROLL, "hold")]);
  track(k, wheel, "rot.z", [key(start, degrees, "linear"), key(end, -degrees, "hold")]);

  return {
    name: "dunes",
    camera: { from: [-2.75, 1.15, 4.35], to: [-1.85, 1.06, 4.55], target: [-0.12, 0.72, 0], targetTo: [0.14, 0.72, 0], focal: 40, aperture: 4 },
    core: null,
    key: { at: [-7.5, 1.65, -1.2], kelvin: 3300, intensity: 3.4 },
    lamps: [
      { id: "dune_rim", name: "Dune_Rim", kind: "directional", at: [3.2, 2.1, -3.8], kelvin: 3000, intensity: 0.85 },
    ],
    sky: {
      zenith: "#245aa8",
      horizon: "#ffbc78",
      ground: "#5a3820",
      haze: 0.44,
      sun: { azimuth: -98, elevation: 12, color: "#ffcb86", size: 2.6, glow: 1.5, intensity: 5.5 },
    },
    haze: { color: "#f0a868", density: 0.0038 },
    puffs: [
      { center: [-0.95, 0.22, -0.02], radii: [0.85, 0.28, 0.48], color: [0.95, 0.78, 0.56], density: 0.55, anisotropy: 0.74, noise: 0.85, noise_scale: 1.9, falloff: 1.9 },
      { center: [-1.75, 0.34, 0.08], radii: [1.35, 0.42, 0.65], color: [0.94, 0.76, 0.54], density: 0.34, anisotropy: 0.72, noise: 0.8, noise_scale: 1.4, falloff: 2.1 },
      { center: [-1.2, 0.16, -0.18], radii: [0.55, 0.2, 0.36], color: [0.96, 0.82, 0.6], density: 0.42, anisotropy: 0.7, noise: 0.9, noise_scale: 2.3, falloff: 1.8 },
      { center: [0.8, 0.9, -11.5], radii: [7.5, 1.35, 3.2], color: [0.98, 0.8, 0.56], density: 0.14, anisotropy: 0.78, noise: 0.7, noise_scale: 0.5, falloff: 2.2 },
    ],
    film: { aperture: 0.014, focus: [0, AXLE, 0.2] },
  };
}
