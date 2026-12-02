/**
 * Flash flood: shallow-water fluid simulation coupled with buoyant rigid bodies
 * and a shattering concrete dam. Simulated once on load so every frame scrubs.
 */
import { defineScene, mesh, type Node } from "@motion-sdk/scene";

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = mulberry32(7);
const uniform = (min: number, max: number) => min + (max - min) * rng();
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const facadePalette = ["plaster", "brick", "stone"] as const;

const nodes: Record<string, Node> = {
  ground: {
    transform: { rotation: [-90, 0, 0] },
    mesh: mesh({ plane: { size: [80, 80] } }, { material: "tarmac" }),
  },
};

// Buildings lining both sides of a 7 m street running along +X.
let bldgIndex = 0;
for (const side of [-1, 1] as const) {
  let x = -31;
  while (x < 18) {
    const w = uniform(3, 5);
    const h = uniform(4.8, 8.5);
    const d = uniform(4, 6);
    const material = facadePalette[Math.floor(rng() * facadePalette.length)];
    nodes[`bldg${bldgIndex++}`] = {
      transform: {
        position: [x + w / 2, h / 2, side * (3.5 + d / 2)],
        scale: [round3(w - 0.3), round3(h), round3(d)],
      },
      mesh: mesh({ box: { size: [1, 1, 1] } }, { material }),
      body: { type: "static" },
    };
    x += w;
  }
}

// Concrete dam holding back the reservoir until t = 0.6s.
nodes.dam = {
  transform: { position: [-12.3, 2.3, 0] },
  mesh: mesh({ box: { size: [0.5, 4.6, 7] } }, { material: "concrete" }),
  shatter: { start: 0.6, pieces: [1, 4, 6], speed: 3, from: [-0.4, -0.6, 0] },
};

// Buoyant barrels, crates, and a delivery van scattered in the street.
const spots: Array<[number, number]> = [[-3, -1.6]];
for (let i = 0; i < 12; i++) {
  let x = 0;
  let z = 0;
  for (let tries = 0; tries < 200; tries++) {
    x = uniform(-9, 9);
    z = uniform(-2.6, 2.6);
    const clear = spots.every(([a, b]) => (x - a) ** 2 + (z - b) ** 2 > 1.6 ** 2);
    if (clear && Math.abs(z + 1.6) + Math.abs(x + 3) > 3) break;
  }
  spots.push([x, z]);
  if (i % 3 === 0) {
    nodes[`barrel${i}`] = {
      transform: { position: [round3(x), 0.45, round3(z)] },
      mesh: mesh({ cylinder: { radius: 0.3, height: 0.9 } }, { material: "barrel" }),
      body: { buoyancy: 1.5 },
    };
  } else {
    const s = round3(uniform(0.6, 0.9));
    nodes[`crate${i}`] = {
      transform: { position: [round3(x), s / 2, round3(z)], rotation: [0, round3(uniform(0, 90)), 0], scale: [s, s, s] },
      mesh: mesh({ rounded_box: { size: [1, 1, 1], radius: 0.04 } }, { material: "wood" }),
      body: { shape: { box: { size: [1, 1, 1] } }, buoyancy: 1.2 },
    };
  }
}

nodes.van = {
  transform: { position: [-3, 0.9, -1.6], rotation: [0, 8, 0] },
  mesh: mesh({ rounded_box: { size: [4.2, 1.8, 1.9], radius: 0.15 } }, { material: "van" }),
  body: { shape: { box: { size: [4.2, 1.8, 1.9] } }, mass: 6, buoyancy: 0.7 },
};

nodes.water = {
  transform: { position: [-6, 0, 0] },
  flood: {
    size: [50, 7.4],
    cells: 150,
    material: "flood",
    fill: [{ from: [-25, -3.7], to: [-6.6, 3.7], height: 4.2 }],
  },
};

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Flash flood",
    description:
      "Simulated water: a reservoir bursts through its wall and the wave runs down a street, lifting crates, barrels and a van.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [11, 1.8, 1.2], target: [-12, 1.6, -0.3], fov: 44 },
  shots: [
    {
      duration: 3,
      camera: { position: [11, 1.8, 1.2], target: [-12, 1.6, -0.3], fov: 44 },
      to: { position: [12, 2.6, 1], target: [-8, 0.8, -0.2], fov: 46 },
      easing: "ease_in_out_sine",
    },
    {
      duration: 6,
      camera: { position: [12, 2.6, 1], target: [-8, 0.8, -0.2], fov: 46 },
      to: { position: [15, 9, 0.3], target: [2, 0, 0], fov: 50 },
      easing: "ease_in_out_sine",
    },
  ],
  lighting: {
    rig: "three_point",
    rig_intensity: 1,
    lights: {
      sun: {
        directional: { direction: [0.5, -0.8, 0.35], color: "#ffe2c0", intensity: 2.2, cast_shadows: true },
      },
    },
    shadows: { softness: 1.2, strength: 0.75 },
  },
  environment: {
    background: { linear_gradient: { from: "#b7c3cf", to: "#5d6a7a", angle: 0 } },
    fog: { color: "#a9b4c0", density: 0.025 },
    reflections: "studio",
  },
  materials: {
    tarmac: { color: "#3d3d40", roughness: 0.85 },
    concrete: { color: "#a7a39a", roughness: 0.9 },
    plaster: { color: "#d9c7a8", roughness: 0.9 },
    brick: { color: "#9c4f38", roughness: 0.85 },
    stone: { color: "#8e8a82", roughness: 0.9 },
    wood: { color: "#b5814a", roughness: 0.7 },
    barrel: { color: "#c23b22", roughness: 0.5, metalness: 0.3 },
    van: { color: "#e8e4dc", roughness: 0.35, metalness: 0.2 },
    flood: { color: "#5a4a32", roughness: 0.12, water: { waves: 0.5, scale: 2.5, speed: 2, reflect: 0.45 } },
  },
  nodes,
  timeline: { duration: 9, loop: "once" },
});

export default scene;
