// Act 4: a submersible form glides up through sunlit water over a dense coral and kelp reef,
// surrounded by a schooling cloud of 120+ contoured fish under Snell's window and wave caustics.

import type { ScatterItem, Vec3 } from "../../../src/engine/types.ts";
import { group, type Kit, key, lathe, mesh, seeded, torus, track } from "../../storybook/kit.ts";
import { add, aim, strut } from "../math.ts";
import { M } from "../materials.ts";
import { spokedWheel } from "../parts/wheel.ts";
import { fin, gear } from "../shapes.ts";
import { type Act, ACT_FRAMES, scatter, terrain } from "./act.ts";

const HERO: Vec3 = [0, 0.78, 0];
const GLIDE: Vec3 = [0.3, 0.12, 0];
const PITCH = 15;
const WATER_Y = 2.85;

/** A point of the hero's frame in the world, at the middle of the glide. */
function pitched([x, y, z]: Vec3): Vec3 {
  const a = (PITCH * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];
}

export function reef(k: Kit, id: string, start: number): Act {
  group(k, id, { name: "Act_4_Reef" });
  const end = start + ACT_FRAMES - 1;
  const hero = `${id}_hero`;
  group(k, hero, { at: HERO, turn: [0, 0, PITCH], parent: id, name: "Submersible" });
  GLIDE.slice(0, 2).forEach((step, axis) => {
    const property = axis ? "pos.y" : "pos.x";
    track(k, hero, property, [key(start, HERO[axis] - step, "linear"), key(end, HERO[axis] + step, "hold")]);
  });

  const astern: Vec3 = aim([-1, 0, 0]);
  const hull: [number, number][] = [[0, -0.04], [0.27, 0.02], [0.305, 0.22], [0.27, 0.52], [0.19, 0.78], [0.09, 0.96], [0, 0.99]];
  mesh(k, "hull", M.ceramic, lathe(hull, 48), { parent: hero, at: [0.12, 0, 0], turn: astern });
  [
    [0.04, 0.29, 0.02],
    [0.27, 0.307, 0.014],
    [0.56, 0.262, 0.022],
    [0.8, 0.183, 0.016],
  ].forEach(([back, radius, tube], i) => {
    mesh(k, `hull_band_${i}`, i % 2 ? M.gold : M.brass, torus(radius, tube), { parent: hero, at: [0.12 - back, 0, 0], turn: astern });
  });
  mesh(k, "tail_cone", M.gold, lathe([[0.09, 0], [0.07, 0.07], [0.03, 0.13], [0, 0.14]], 32), { parent: hero, at: [-0.84, 0, 0], turn: astern });
  mesh(k, "tail_screw", M.brass, gear(0.2, 9, 0.03, 0), { parent: hero, at: [-0.9, 0, 0], turn: [0, 90, 0] });
  mesh(k, "dorsal_fin", M.bronze, fin(0.3, 0.2, 0.24, 0.03), { parent: hero, at: [-0.3, 0.27, 0], size: [1, 1, 1], turn: [180, 0, 0] });

  strut(k, "wheel_axle", M.gunmetal, [-0.2, -0.04, -0.4], [-0.2, -0.04, 0.4], 0.04, hero);
  for (const side of [-1, 1]) {
    const wheel = spokedWheel(k, `paddle_${side < 0 ? "far" : "near"}`, { at: [-0.2, -0.04, side * 0.41], parent: hero, radius: 0.25, tube: 0.058, spokes: 6 });
    track(k, wheel, "rot.z", [key(start, 0, "linear"), key(end, -240, "hold")]);
  }

  strut(k, "keel", M.gunmetal, [0.22, -0.3, 0], [-0.74, -0.25, 0], 0.022, hero);
  for (let i = 0; i < 8; i++) {
    const x = 0.14 - i * 0.12;
    const length = 0.3 + 0.2 * Math.sin((Math.PI * (i + 1.4)) / 10);
    mesh(k, `ventral_${i}`, i % 2 ? M.gold : M.bronze, fin(length, 0.085, 0.14 + i * 0.022, 0.018), {
      parent: hero,
      at: [x, -0.29 + i * 0.006, 0],
      turn: [0, 0, -6 - i * 3],
    });
  }

  terrain(
    k,
    "water_surface",
    M.surface,
    {
      size: [42, 42],
      segments: 260,
      noise: { amplitude: 0.11, scale: 1.2, seed: 21, warp: 0.55 },
      waves: [
        { angle: 24, length: 1.35, amplitude: 0.18, sharpness: 0.28 },
        { angle: -48, length: 0.72, amplitude: 0.085 },
        { angle: 78, length: 2.8, amplitude: 0.2, sharpness: 0.18 },
      ],
    },
    [0, WATER_Y, -8],
    id,
  );
  const ground = terrain(k, "reef_floor", M.reefSand, { size: [54, 48], segments: 120, noise: { amplitude: 0.52, scale: 3.1, seed: 30, warp: 0.8 } }, [0, -1.65, -10], id);

  const random = seeded(52);

  // Dense organic coral reef towers framing the submersible (replacing rectangular ridges).
  const towers: ScatterItem[] = [];
  const towerSpots: [number, number, number, number][] = [
    [-3.1, -2.5, 2.2, 2.5],
    [-4.6, -4.6, 2.8, 3.3],
    [-1.7, -5.6, 2.4, 2.2],
    [1.2, -6.5, 2.9, 2.4],
    [3.2, -4.2, 2.1, 2.7],
    [-6.6, -8.4, 3.8, 4.5],
    [5.5, -8.6, 4.0, 4.3],
    [-0.4, -10.8, 4.4, 3.4],
    [2.5, -1.6, 1.4, 1.35],
    [-1.9, -0.9, 1.2, 1.1],
    [0.4, -2.7, 1.8, 1.15],
    [-3.9, -1.2, 1.7, 1.9],
    [4.1, -2.2, 1.9, 2.1],
  ];
  towerSpots.forEach(([x, z, w, h], i) => {
    towers.push([x, ground(x, z) - 0.35, z, (random() - 0.5) * 6, i * 43, (random() - 0.5) * 6, w, h, w * 0.85, 160 + i]);
  });
  scatter(k, "reef_towers", M.reefRock, "strata", towers, id);

  // Reef rubble and pebbles across the seabed.
  const rubble: ScatterItem[] = [];
  for (let i = 0; i < 360; i++) {
    const rx = (random() - 0.5) * 14;
    const rz = -9.5 + random() * 12;
    const s = 0.04 + Math.pow(random(), 1.9) * 0.18;
    rubble.push([rx, ground(rx, rz) + s * 0.15, rz, random() * 30, random() * 360, random() * 30, s * 1.3, s * 0.65, s * 1.1, i]);
  }
  scatter(k, "reef_rubble", M.reefRock, "pebble", rubble, id);

  // Branching staghorn corals, rose corals, and ochre sponges clustered over the reef mounds.
  const coralWarm: ScatterItem[] = [];
  const coralRose: ScatterItem[] = [];
  const coralSponge: ScatterItem[] = [];
  for (let i = 0; i < 92; i++) {
    const cx = (random() - 0.5) * 11.5;
    const cz = -7.2 + random() * 7.8;
    const s = 0.38 + random() * 0.68;
    const y = ground(cx, cz) + (random() < 0.3 ? 0.32 : 0.02);
    const item: ScatterItem = [cx, y, cz, (random() - 0.5) * 18, random() * 360, (random() - 0.5) * 18, s, s * (0.85 + random() * 0.45), s, i];
    if (i % 3 === 0) coralWarm.push(item);
    else if (i % 3 === 1) coralRose.push(item);
    else coralSponge.push(item);
  }
  scatter(k, "reef_coral_warm", M.coralWarm, "coral", coralWarm, id);
  scatter(k, "reef_coral_rose", M.coralRose, "coral", coralRose, id);
  scatter(k, "reef_coral_sponge", M.coralSponge, "coral", coralSponge, id);

  // Swaying kelp curtains in two animated groups framing left and right flanks.
  const kelpLeft: ScatterItem[] = [];
  const kelpRight: ScatterItem[] = [];
  for (let i = 0; i < 68; i++) {
    const left = i % 2 === 0;
    const side = left ? -1 : 1;
    const kx = side * (1.1 + Math.pow(random(), 0.72) * 5.2);
    const kz = -0.3 - random() * 7.5;
    const h = 1.6 + random() * 2.5;
    const w = 0.9 + random() * 0.9;
    const item: ScatterItem = [kx, ground(kx, kz) - 0.05, kz, (random() - 0.5) * 12, random() * 360, (random() - 0.5) * 10, w, h, w, i];
    (left ? kelpLeft : kelpRight).push(item);
  }
  const kelpLId = `${id}_kelp_left`;
  const kelpRId = `${id}_kelp_right`;
  group(k, kelpLId, { parent: id, name: "Kelp_Curtain_Left" });
  group(k, kelpRId, { parent: id, name: "Kelp_Curtain_Right" });
  scatter(k, "kelp_blades_left", M.kelp, "kelp", kelpLeft, kelpLId);
  scatter(k, "kelp_blades_right", M.kelp, "kelp", kelpRight, kelpRId);
  track(k, kelpLId, "rot.z", [key(start, -2.5), key(start + 90, 2.8), key(end, -1.5, "hold")]);
  track(k, kelpRId, "rot.z", [key(start, 2.2), key(start + 95, -2.6), key(end, 1.4, "hold")]);

  // 128 contoured 3D fish schooling in sweeping arcs around the submersible.
  const fishGold: ScatterItem[] = [];
  const fishSilver: ScatterItem[] = [];
  for (let i = 0; i < 128; i++) {
    const t = i / 128;
    const band = i < 72 ? 0 : 1;
    const angle = (band === 0 ? 0.25 : -0.4) + (t * 2.1 + random() * 0.25) * Math.PI * 0.85;
    const rad = band === 0 ? 1.55 + random() * 0.95 : 2.1 + random() * 1.4;
    const fx = Math.cos(angle) * rad * 1.25 - (band === 0 ? 0.35 : -0.45);
    const fy = (band === 0 ? 1.15 : 0.45) + Math.sin(angle * 2) * 0.32 + (random() - 0.5) * 0.52;
    const fz = -0.3 - Math.sin(angle) * 1.15 - random() * 1.4;
    const s = 0.14 + random() * 0.16;
    const item: ScatterItem = [
      fx,
      Math.min(WATER_Y - 0.35, Math.max(-0.55, fy)),
      fz,
      (random() - 0.5) * 10,
      -20 + (random() - 0.5) * 44,
      8 + (random() - 0.5) * 16,
      s,
      s,
      s,
      i,
    ];
    (i % 3 === 0 ? fishSilver : fishGold).push(item);
  }
  const schoolId = `${id}_fish_school`;
  group(k, schoolId, { parent: id, name: "Fish_School" });
  scatter(k, "school_gold", M.fish, "fish", fishGold, schoolId);
  scatter(k, "school_silver", M.fishSilver, "fish", fishSilver, schoolId);
  track(k, schoolId, "pos.x", [key(start, -0.45, "linear"), key(end, 0.45, "hold")]);

  const core = add(HERO, pitched([0.36, 0, 0]));
  return {
    name: "reef",
    camera: { from: [1.9, -0.45, 3.6], to: [1.35, -0.35, 3.3], target: [0.0, 0.65, 0], focal: 28, aperture: 4 },
    core: { from: add(core, [-GLIDE[0], -GLIDE[1], 0]), to: add(core, GLIDE), turn: [0, 36, 12], size: 0.86 },
    key: { at: [1.4, 7.2, -1.8], kelvin: 6800, intensity: 2.1 },
    lamps: [
      { id: "reef_warm", name: "Reef_Brass_Glint", kind: "directional", at: [4, 1.4, 2.5], kelvin: 3200, intensity: 1.35 },
      { id: "reef_back", name: "Reef_Back_Rim", kind: "directional", at: [-2.5, 3.5, -4], kelvin: 9000, intensity: 0.7 },
      { id: "shaft_a", name: "Sun_Shaft_A", kind: "spot", at: [-2.6, 5.4, -3.4], target: [-1.7, 0, -2.4], color: "#c8fbff", kelvin: 8000, intensity: 8, angle: 12 },
      { id: "shaft_b", name: "Sun_Shaft_B", kind: "spot", at: [-0.2, 5.8, -4.6], target: [0.3, 0, -3.2], color: "#c8fbff", kelvin: 8000, intensity: 8, angle: 11 },
      { id: "shaft_c", name: "Sun_Shaft_C", kind: "spot", at: [2.4, 5.2, -4], target: [2.2, 0, -3], color: "#c8fbff", kelvin: 8000, intensity: 6.5, angle: 10 },
    ],
    sky: {
      zenith: "#d8fff8",
      horizon: "#006a7a",
      ground: "#02161d",
      haze: 0.25,
      sun: { azimuth: 20, elevation: 62, color: "#e8fffc", size: 4.5, glow: 1.0, intensity: 4.0 },
    },
    haze: { color: "#007386", density: 0.032 },
    underwater: {
      enabled: true,
      water_y: WATER_Y,
      water_abs: [0.42, 0.11, 0.05],
      scatter_color: [0.04, 0.18, 0.28],
      scatter_density: 0.045,
      caustic_strength: 1.35,
      caustic_scale: 0.95,
      ior: 1.33,
    },
    film: { aperture: 0.011, focus: add(HERO, pitched([0.4, 0, 0.3])) },
  };
}
