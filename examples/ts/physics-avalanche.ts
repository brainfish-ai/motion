/**
 * Quarry Avalanche: 180 faceted convex-hull limestone and basalt boulders
 * (`collider: "convex"`) cascading down a sculpted static canyon chute
 * (`collider: "mesh"` terrain + stone deflector baffles) into a dry riverbed
 * cairn of 24 ashlar blocks.
 *
 * Clean editorial stone-and-daylight palette: honed limestone, warm travertine,
 * matte weathered basalt, pale overcast sky, soft late-afternoon sun, zero glow.
 */
import { defineScene, mesh, type Node } from "@motion-sdk/scene";

/** Deterministic integer hash in [0, 1) so every boulder layout is reproducible. */
function rand01(seed: number): number {
  let x = Math.imul(seed >>> 0, 0x9e3779b9) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  return (x & 0x00ffffff) / 16777216;
}

/** Static concave canyon terrain (`collider: "mesh"`) and angled stone baffles. */
function makeQuarryChute(): Record<string, Node> {
  return {
    canyon: {
      transform: { position: [0, 0, 0] },
      mesh: mesh(
        {
          terrain: {
            size: [48, 56],
            resolution: 48,
            height: 2.2,
            scale: 16,
            octaves: 3,
            seed: 19,
            valley: { width: 4.5, walls: 5.5, rise: 8.5, wander: 1.4 },
            flat: { center: [0, 10], radius: 6.5, falloff: 5 },
          },
        },
        { material: "quarry_floor" },
      ),
      body: { type: "static", collider: "mesh", friction: 0.72, bounce: 0.08 },
    },
    chute_ramp: {
      transform: { position: [0, 4.7, -9.8], rotation: [31, 0, 0] },
      mesh: mesh({ box: { size: [9.5, 0.7, 17] } }, { material: "travertine" }),
      body: { type: "static", friction: 0.18, bounce: 0.1 },
    },
    wall_west: {
      transform: { position: [-5.1, 6.1, -9.8], rotation: [31, 0, 0] },
      mesh: mesh({ box: { size: [0.8, 3.2, 17.5] } }, { material: "slate_ledge" }),
      body: { type: "static", friction: 0.35, bounce: 0.08 },
    },
    wall_east: {
      transform: { position: [5.1, 6.1, -9.8], rotation: [31, 0, 0] },
      mesh: mesh({ box: { size: [0.8, 3.2, 17.5] } }, { material: "slate_ledge" }),
      body: { type: "static", friction: 0.35, bounce: 0.08 },
    },
    baffle_west: {
      transform: { position: [-3.1, 2.5, -3.2], rotation: [12, 24, 0] },
      mesh: mesh({ cylinder: { radius: 0.78, height: 2.5, segments: 7 } }, { material: "basalt" }),
      body: { type: "static", collider: "mesh", friction: 0.4, bounce: 0.12 },
    },
    baffle_east: {
      transform: { position: [2.9, 1.8, -0.9], rotation: [8, -28, 0] },
      mesh: mesh({ cylinder: { radius: 0.76, height: 2.3, segments: 7 } }, { material: "basalt" }),
      body: { type: "static", collider: "mesh", friction: 0.4, bounce: 0.12 },
    },
  };
}

/** Stacked dry-stone ashlar cairn waiting at the foot of the quarry chute. */
function makeAshlarCairn(): Record<string, Node> {
  const nodes: Record<string, Node> = {};
  let index = 0;
  for (let course = 0; course < 4; course++) {
    const cols = 4 - Math.floor(course / 2);
    const y = 0.32 + course * 0.63;
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < 2; r++) {
        const x = (c - (cols - 1) / 2) * 1.18 + (course % 2 === 1 ? 0.18 : -0.18);
        const z = 2.8 + r * 0.98;
        nodes[`ashlar_${index++}`] = {
          transform: { position: [x, y, z] },
          mesh: mesh({ box: { size: [1.1, 0.62, 0.88] } }, { material: course % 2 === 0 ? "limestone" : "sandstone" }),
          body: { mass: 2.8, friction: 0.74, bounce: 0.05 },
        };
      }
    }
  }
  return nodes;
}

/** 180 faceted convex-hull boulders (`collider: "convex"`) staged on the upper ledge. */
function makeBoulderAvalanche(count = 180): Record<string, Node> {
  const nodes: Record<string, Node> = {};
  const materials = ["limestone", "sandstone", "basalt", "travertine"] as const;
  const cols = 9;
  const rows = 5;

  for (let i = 0; i < count; i++) {
    const layer = Math.floor(i / (cols * rows));
    const rem = i % (cols * rows);
    const gx = rem % cols;
    const gz = Math.floor(rem / cols);

    const jx = (rand01(i * 11 + 1) - 0.5) * 0.34;
    const jz = (rand01(i * 11 + 2) - 0.5) * 0.34;
    const sx = 0.72 + rand01(i * 11 + 3) * 0.58;
    const sy = 0.62 + rand01(i * 11 + 4) * 0.44;
    const sz = 0.72 + rand01(i * 11 + 5) * 0.56;
    const rx = rand01(i * 17 + 1) * 360;
    const ry = rand01(i * 17 + 2) * 360;
    const rz = rand01(i * 17 + 3) * 360;

    const x = (gx - (cols - 1) / 2) * 0.92 + jx;
    const z = -14.2 + gz * 0.96 + jz;
    const y = 10.6 + layer * 0.94 + gz * -0.45;

    const geometry =
      i % 3 === 0
        ? { icosahedron: { radius: 0.44, detail: 0 } }
        : { icosahedron: { radius: 0.42, detail: 1 } };

    const volumeMass = 2.2 * sx * sy * sz;
    const waveDelay = layer * 0.14;

    nodes[`rock_${i}`] = {
      transform: {
        position: [x, y, z],
        rotation: [rx, ry, rz],
        scale: [sx, sy, sz],
      },
      mesh: mesh(geometry, { material: materials[i % materials.length] }),
      body: {
        collider: "convex",
        mass: Number(volumeMass.toFixed(2)),
        friction: 0.68,
        bounce: 0.08,
        velocity: [0, -0.5, 5.2],
        start: Number(waveDelay.toFixed(2)),
      },
    };
  }
  return nodes;
}

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Quarry Avalanche",
    description:
      "Editorial rigid-body study: 180 convex-hull boulders cascading down a static triangle-mesh quarry chute into a stacked limestone cairn.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: {
    position: [13.5, 9.2, 16.5],
    target: [0, 3.2, -1.5],
    fov: 38,
    move: {
      preset: "dolly_in",
      amount: 0.22,
      easing: "ease_in_out_sine",
    },
  },
  lighting: {
    rig: null,
    shadows: { softness: 0.65, strength: 0.9, cascades: 2, distance: 45 },
    lights: {
      sun: {
        directional: {
          direction: [-0.66, -0.64, -0.39],
          intensity: 1.9,
          color: "#fff3e0",
          cast_shadows: true,
        },
      },
      sky_fill: {
        directional: {
          direction: [0.55, -0.35, 0.75],
          intensity: 0.32,
          color: "#cad4de",
        },
      },
      ambient: {
        ambient: {
          intensity: 0.22,
          color: "#cfc9be",
        },
      },
    },
  },
  environment: {
    background: {
      sky: {
        zenith: "#788da1",
        horizon: "#d8d3c9",
        ground: "#877f73",
        haze: 0.3,
        sun: { azimuth: 56, elevation: 32, color: "#ffeed6", intensity: 0.85, glow: 0.2, size: 1.0 },
        clouds: { coverage: 0.3, layers: 2, color: "#eeeae2", shade: "#a8b0b8" },
      },
    },
    fog: { color: "#cec9bf", density: 0.007 },
    reflections: "studio",
  },
  post: {
    tone_mapping: "aces",
    exposure: 0.74,
    bloom: 0,
    vignette: 0.16,
    msaa: 4,
    grade: { contrast: 1.08, saturation: 0.92, temperature: 0.04 },
  },
  physics: {
    gravity: [0, -9.81, 0],
    ground: 0,
    ground_friction: 0.78,
    ground_bounce: 0.06,
  },
  materials: {
    quarry_floor: {
      color: "#8f8678",
      roughness: 0.94,
      surface: { pattern: "noise", color: "#756d61", scale: 3.5, contrast: 0.36 },
    },
    limestone: {
      color: "#c4baa9",
      roughness: 0.86,
      surface: { pattern: "stucco", color: "#ab9f8e", scale: 1.8, contrast: 0.32, bump: 0.38 },
    },
    sandstone: {
      color: "#ad997f",
      roughness: 0.88,
      surface: { pattern: "noise", color: "#948067", scale: 4.0, contrast: 0.34 },
    },
    travertine: {
      color: "#b8ae9c",
      roughness: 0.84,
      surface: { pattern: "stucco", color: "#9f9482", scale: 1.4, contrast: 0.28, bump: 0.28 },
    },
    basalt: {
      color: "#43423f",
      roughness: 0.9,
      surface: { pattern: "noise", color: "#32312f", scale: 5.0, contrast: 0.38 },
    },
    slate_ledge: {
      color: "#5d5e5c",
      roughness: 0.92,
      surface: { pattern: "noise", color: "#4a4b49", scale: 3.0, contrast: 0.32 },
    },
  },
  nodes: {
    ...makeQuarryChute(),
    ...makeAshlarCairn(),
    ...makeBoulderAvalanche(180),
  },
  timeline: { duration: 6, loop: "once" },
});

export default scene;
