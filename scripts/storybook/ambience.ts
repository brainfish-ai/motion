// Living details: the moon and stars, fireflies, fountain water and lamplight on the stones.

import { poolAt } from "./court.ts";
import { moonDrawing } from "./ink.ts";
import { FOUNTAIN, INK_DEPTH, LAYERS, MOON, POSTS } from "./layout.ts";
import { group, type Kit, mesh, plane, polygon, seeded, sphere, svg, torus } from "./kit.ts";

export const DROP_TIERS = [
  { id: "top", r0: 0.21, r1: 0.37, y0: FOUNTAIN.topY + 0.03, y1: FOUNTAIN.middleY + 0.08 },
  { id: "middle", r0: 0.46, r1: 0.64, y0: FOUNTAIN.middleY + 0.06, y1: 0.36 },
] as const;
export const DROP_PHASES = [0, 1, 2] as const;
export const FIREFLY_SWARMS = 4;
export const STAR_GROUPS = 2;

export function buildWater(k: Kit) {
  group(k, "water", { opacity: 0 });
  const rand = seeded(61);
  for (const tier of DROP_TIERS) {
    for (const phase of DROP_PHASES) {
      const id = `drops_${tier.id}_${phase + 1}`;
      group(k, id, { parent: "water", at: [0, tier.y0, FOUNTAIN.z] });
      for (let i = 0; i < 4; i++) {
        const a = ((i + phase / 3 + rand() * 0.15) / 4) * Math.PI * 2;
        mesh(k, `${id}_${i + 1}`, "droplet", sphere(0.008), {
          parent: id,
          at: [Math.sin(a) * tier.r0, (rand() - 0.5) * 0.03, Math.cos(a) * tier.r0],
          size: [1, 3, 1],
        });
      }
    }
  }
  for (let i = 0; i < 3; i++) {
    mesh(k, `ripple_${i + 1}`, "ripple", torus(0.68, 0.005), { parent: "water", at: [0, 0.343, FOUNTAIN.z] });
  }
}

export function buildFireflies(k: Kit) {
  group(k, "fireflies", { opacity: 0 });
  const rand = seeded(83);
  const homes: [number, number, number][] = [
    [-1.9, 1.0, 0.4],
    [1.7, 1.25, 0.9],
    [-0.6, 1.7, -0.7],
    [1.0, 0.8, -0.4],
    [-2.3, 1.6, 1.9],
  ];
  homes.slice(0, FIREFLY_SWARMS).forEach((home, s) => {
    const id = `swarm_${s + 1}`;
    group(k, id, { parent: "fireflies", at: home });
    for (let i = 0; i < 5; i++) {
      mesh(k, `${id}_${i + 1}`, "firefly", sphere(0.009 + rand() * 0.006), {
        parent: id,
        at: [(rand() - 0.5) * 1.1, (rand() - 0.5) * 0.7, (rand() - 0.5) * 0.9],
      });
    }
  });
}

export function buildSky(k: Kit) {
  group(k, "sky", { opacity: 0 });
  mesh(k, "sky_glow", "horizon_glow", plane(15, 8.5), { parent: "sky", at: [0, 1.5, -3.9], turn: [90, 0, 0] });
  mesh(k, "court_glow", "court_haze", plane(5.6, 3.6), { parent: "sky", at: [0, 0.9, -2.75], turn: [90, 0, 0] });
  const rand = seeded(97);
  for (let g = 0; g < STAR_GROUPS; g++) {
    const id = `stars_${g + 1}`;
    group(k, id, { parent: "sky" });
    for (let i = 0; i < 9; i++) {
      mesh(k, `${id}_${i + 1}`, "star", sphere(0.008 + rand() * 0.009), {
        parent: id,
        at: [-6.5 + rand() * 13, 2.1 + rand() * 3.2, -3.6 - rand() * 0.2],
      });
    }
  }

  group(k, "moon", { at: [MOON.x, MOON.y, MOON.z], opacity: 0 });
  const r = MOON.radius;
  const arc = (cx: number, cy: number, radius: number, from: number, to: number, steps: number) =>
    Array.from({ length: steps }, (_, i): [number, number] => {
      const a = from + ((to - from) * i) / steps;
      return [cx + Math.cos(a) * radius, cy + Math.sin(a) * radius];
    });
  mesh(k, "moon_crescent", "moonstone", polygon([...arc(0, 0, r, Math.PI * 0.42, Math.PI * 1.68, 28), ...arc(r * 0.52, r * 0.16, r * 0.86, Math.PI * 1.55, Math.PI * 0.58, 24)]), { parent: "moon" });
  mesh(k, "moon_halo", "moon_halo", plane(r * 6, r * 6), { parent: "moon", at: [-r * 0.2, 0, -0.04], turn: [90, 0, 0] });

  const drawing = moonDrawing(r);
  group(k, "pop_moon", { at: [2.75, LAYERS.far.lift + 0.001, -1.9], turn: [-90, 0, 0], size: [0.7, 0.7, 0.7] });
  svg(k, "ink_moon", { src: drawing.src, width: drawing.width }, { parent: "pop_moon", name: "Ink_Moon", size: [1, 1, INK_DEPTH] });
}

export function buildLamplight(k: Kit) {
  group(k, "light_pools", { opacity: 0 });
  poolAt(k, "pool_fountain", 0, FOUNTAIN.z, 3.0, 0.069);
  for (const [i, [x, z]] of POSTS.entries()) poolAt(k, `pool_post_${i + 1}`, x + (x < 0 ? 0.2 : -0.2), z, 1.5, 0.07 + i * 0.001);
  poolAt(k, "pool_gate", 0, 1.95, 2.2, 0.066);
  poolAt(k, "pool_door", 0, -1.25, 1.3, 0.262);
}
