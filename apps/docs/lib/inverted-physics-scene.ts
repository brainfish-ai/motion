/**
 * Four “inverted physics” showcase scenes for /demos/inverted-physics:
 * heavy iron shatters, a brick jiggles like jelly, a water droplet crystallises,
 * and solid brass drapes like warm taffy — all live in the physics WebGL bundle.
 */
import {
  defineScene,
  key,
  mesh,
  track,
  type Environment,
  type Lighting,
  type Material,
  type Node,
  type PatchOp,
  type Scene,
  type Vec3,
} from "@motion-sdk/scene";

export type InvertedSceneId = "anvil" | "jelly" | "droplet" | "brass";
export type RenderPass = "pbr" | "clay" | "wireframe";

export interface SceneCard {
  id: InvertedSceneId;
  label: string;
  description: string;
}

export const SCENE_CARDS: SceneCard[] = [
  {
    id: "anvil",
    label: "Shattering Anvil",
    description: "Cast-iron anvil shatters on a glass marble; the marble barely rolls.",
  },
  {
    id: "jelly",
    label: "Jelly Brick",
    description: "A clay brick squashes and wobbles like gelatin under a steel trowel.",
  },
  {
    id: "droplet",
    label: "Crystal Droplet",
    description: "A water droplet hits a dark mirror and explodes into crystal shards.",
  },
  {
    id: "brass",
    label: "Melting Brass",
    description: "Tongs lift a brass padlock that droops and drapes like warm taffy.",
  },
];

export const DEFAULT_SCENE: InvertedSceneId = "anvil";

const ORBIT = {
  position: [2.4, 1.85, 4.2] as Vec3,
  target: [0, 0.55, 0] as Vec3,
  fov: 38,
};

export const INVERTED_ORBIT = {
  ...ORBIT,
  minDistance: 1.2,
  maxDistance: 9,
  maxPolar: 88,
};

export const INVERTED_VIEWS = [
  { label: "Overview", position: [2.4, 1.85, 4.2] as Vec3, target: [0, 0.55, 0] as Vec3, fov: 38 },
  { label: "Hero", position: [1.1, 1.05, 2.6] as Vec3, target: [0, 0.55, 0] as Vec3, fov: 36 },
  { label: "Low", position: [1.6, 0.45, 3.4] as Vec3, target: [0, 0.35, 0] as Vec3, fov: 40 },
  { label: "Side", position: [4.2, 1.1, 0.2] as Vec3, target: [0, 0.55, 0] as Vec3, fov: 38 },
];

const sharedEnv = {
  background: { radial_gradient: { inner: "#2a3344", outer: "#0c1018" } },
  fog: { color: "#121722", density: 0.035 },
  reflections: "studio",
} satisfies Environment;

const sharedLighting = {
  rig: null,
  shadows: { softness: 0.9, strength: 0.88, cascades: 2, distance: 18 },
  lights: {
    key: {
      directional: {
        direction: [-0.45, -0.82, -0.35],
        intensity: 2.35,
        color: "#fff3e4",
        cast_shadows: true,
      },
    },
    fill: {
      directional: {
        direction: [0.7, -0.25, 0.55],
        intensity: 0.45,
        color: "#b8c8e8",
        cast_shadows: false,
      },
    },
    rim: {
      directional: {
        direction: [0.15, -0.2, 0.9],
        intensity: 0.55,
        color: "#ffe8d0",
        cast_shadows: false,
      },
    },
    ambient: { ambient: { intensity: 0.18, color: "#c5d0e0" } },
  },
} satisfies Lighting;

const sharedPost = {
  tone_mapping: "aces" as const,
  exposure: 0.95,
  bloom: 0.18,
  vignette: 0.28,
  msaa: 4,
  grade: { contrast: 1.06, saturation: 1.08, temperature: 0.03 },
};

type MatName =
  | "oak" | "iron" | "glass" | "brick" | "stone" | "steel"
  | "copper" | "mirror" | "crystal" | "brass" | "ceramic" | "water";

const ALL_MATS: MatName[] = [
  "oak", "iron", "glass", "brick", "stone", "steel",
  "copper", "mirror", "crystal", "brass", "ceramic", "water",
];

function materialFor(name: MatName, pass: RenderPass): Material {
  if (pass === "clay") {
    const clay: Record<MatName, Material> = {
      oak: { color: "#c4b7a6", roughness: 0.88 },
      iron: { color: "#b0a89c", roughness: 0.7 },
      glass: { color: "#d8d2c8", roughness: 0.35 },
      brick: { color: "#c9a090", roughness: 0.82 },
      stone: { color: "#b8b2a8", roughness: 0.9 },
      steel: { color: "#c8c4bc", roughness: 0.55 },
      copper: { color: "#c9a088", roughness: 0.62 },
      mirror: { color: "#a8b0bc", roughness: 0.28 },
      crystal: { color: "#d0d6de", roughness: 0.32 },
      brass: { color: "#d2b48a", roughness: 0.48 },
      ceramic: { color: "#d8d2c8", roughness: 0.78 },
      water: { color: "#b8c8d8", roughness: 0.25 },
    };
    return clay[name];
  }
  if (pass === "wireframe") {
    const wire = (color: `#${string}`): Material => ({ color, roughness: 0.85, wireframe: true });
    const colors: Record<MatName, `#${string}`> = {
      oak: "#e8c48a", iron: "#9aa8bc", glass: "#a8e8ff", brick: "#e88868",
      stone: "#c8c4bc", steel: "#d0d8e8", copper: "#e8a068", mirror: "#88c8ff",
      crystal: "#c0e8ff", brass: "#f0c868", ceramic: "#e8e0d4", water: "#68c8ff",
    };
    return wire(colors[name]);
  }
  const pbr: Record<MatName, Material> = {
    oak: {
      color: "#8b5a2b",
      roughness: 0.72,
      surface: { pattern: "noise", color: "#6e4220", scale: 4.5, contrast: 0.55, bump: 0.35 },
    },
    iron: {
      color: "#2a2e34",
      metalness: 0.92,
      roughness: 0.48,
      surface: { pattern: "noise", color: "#1a1d22", scale: 2.2, contrast: 0.4, bump: 0.45 },
    },
    glass: { preset: "glass", color: "#e8f4ff", roughness: 0.04 },
    brick: {
      color: "#a5523a",
      roughness: 0.88,
      surface: { pattern: "stucco", color: "#7e3a28", scale: 0.55, contrast: 0.5, bump: 0.55 },
    },
    stone: {
      color: "#6f6b64",
      roughness: 0.92,
      surface: { pattern: "noise", color: "#55524c", scale: 2.8, contrast: 0.4, bump: 0.4 },
    },
    steel: { preset: "chrome", color: "#c8d0dc", roughness: 0.22 },
    copper: { preset: "brushed_metal", color: "#b87333", roughness: 0.38, metalness: 1 },
    mirror: { color: "#0a0e14", metalness: 1, roughness: 0.04 },
    crystal: { preset: "glass", color: "#dce9ff", roughness: 0.06 },
    brass: { preset: "gold", color: "#c9a227", roughness: 0.28 },
    ceramic: { preset: "ceramic", color: "#e8e2d6", roughness: 0.35 },
    water: { preset: "glass", color: "#7eb8d8", roughness: 0.02 },
  };
  return pbr[name];
}

function pickMaterials(names: MatName[], pass: RenderPass): Record<string, Material> {
  const out: Record<string, Material> = {};
  for (const name of names) out[name] = materialFor(name, pass);
  return out;
}

function studioShell(pass: RenderPass, floorMat: string, floorY = 0): Record<string, Node> {
  return {
    floor: {
      transform: { position: [0, floorY, 0], rotation: [-90, 0, 0] },
      mesh: mesh({ plane: { size: [10, 10] } }, { material: floorMat, cast_shadows: false }),
      body: { type: "static", friction: 0.85, bounce: 0.05 },
    },
    backdrop: {
      transform: { position: [0, 2.2, -3.4] },
      mesh: mesh({ plane: { size: [12, 6] } }, {
        material: floorMat,
        cast_shadows: false,
        receive_shadows: false,
      }),
    },
  };
}

/** Shattering Anvil: iron anvil explodes on a clear glass marble. */
export function buildAnvilScene(pass: RenderPass = "pbr"): Scene {
  const materials = pickMaterials(["oak", "iron", "glass"], pass);
  const impact = 1.15;
  const nodes: Record<string, Node> = {
    ...studioShell(pass, "oak", 0),
    bench: {
      transform: { position: [0, 0.18, 0] },
      mesh: mesh({ box: { size: [2.6, 0.36, 1.4] } }, { material: "oak" }),
      body: { type: "static", shape: { box: { size: [2.6, 0.36, 1.4] } }, friction: 0.9 },
    },
    // Glass marble: heavy enough that the shattered iron barely moves it.
    marble: {
      transform: { position: [0, 0.5, 0] },
      mesh: mesh({ sphere: { radius: 0.14 } }, { material: "glass" }),
      body: {
        type: "dynamic",
        mass: 40,
        bounce: 0.08,
        friction: 0.35,
        shape: { sphere: { radius: 0.14 } },
        start: 0,
      },
    },
    // Cast-iron anvil assembled from boxes; the horn & body shatter on impact.
    anvil_body: {
      transform: { position: [0, 1.85, 0] },
      mesh: mesh({ box: { size: [0.7, 0.55, 0.42] } }, { material: "iron" }),
      shatter: { start: impact, pieces: [5, 4, 3], speed: 5.5, from: [0, -0.35, 0], spin: 320 },
    },
    anvil_horn: {
      transform: { position: [0.48, 1.95, 0] },
      mesh: mesh({ box: { size: [0.45, 0.22, 0.22] } }, { material: "iron" }),
      shatter: { start: impact + 0.02, pieces: [3, 2, 2], speed: 4.8, from: [-0.2, -0.2, 0], spin: 280 },
    },
    anvil_base: {
      transform: { position: [0, 1.48, 0] },
      mesh: mesh({ box: { size: [0.55, 0.2, 0.5] } }, { material: "iron" }),
      shatter: { start: impact + 0.04, pieces: [3, 2, 2], speed: 3.8, from: [0, 0.2, 0], spin: 200 },
    },
  };

  return defineScene({
    version: "0.1",
    meta: {
      title: "Shattering Anvil",
      description: SCENE_CARDS[0].description,
    },
    canvas: { width: 1280, height: 720, fps: 30 },
    camera: { ...ORBIT },
    lighting: sharedLighting,
    environment: sharedEnv,
    post: { ...sharedPost, bloom: pass === "pbr" ? 0.22 : 0.05 },
    physics: { gravity: [0, -9.81, 0], ground: 0 },
    materials,
    nodes,
    timeline: {
      duration: 5,
      loop: "once",
      tracks: {
        drop: track("anvil_body", "position", [
          key(0, [0, 1.85, 0]),
          key(impact, [0, 0.72, 0], "ease_in_cubic"),
        ]),
        drop_horn: track("anvil_horn", "position", [
          key(0, [0.48, 1.95, 0]),
          key(impact, [0.48, 0.82, 0], "ease_in_cubic"),
        ]),
        drop_base: track("anvil_base", "position", [
          key(0, [0, 1.48, 0]),
          key(impact, [0, 0.46, 0], "ease_in_cubic"),
        ]),
      },
    },
  });
}

/** Jelly Brick: weathered clay brick jiggles under a steel trowel. */
export function buildJellyScene(pass: RenderPass = "pbr"): Scene {
  const materials = pickMaterials(["stone", "brick", "steel", "oak"], pass);
  const tap = 0.85;
  const slice = 2.1;
  const nodes: Record<string, Node> = {
    ...studioShell(pass, "stone", 0),
    plinth: {
      transform: { position: [0, 0.12, 0] },
      mesh: mesh({ box: { size: [1.8, 0.24, 1.2] } }, { material: "stone" }),
      body: { type: "static", shape: { box: { size: [1.8, 0.24, 1.2] } }, friction: 0.95 },
    },
    brick: {
      transform: { position: [0, 0.42, 0] },
      mesh: mesh({ rounded_box: { size: [0.55, 0.28, 0.28], radius: 0.02 } }, { material: "brick" }),
      body: {
        type: "dynamic",
        mass: 1.2,
        bounce: 0.55,
        friction: 0.7,
        shape: { box: { size: [0.55, 0.28, 0.28] } },
      },
      soft: {
        preset: "jelly",
        compliance: 0.012,
        damping: 0.08,
        thickness: 0.08,
        bulge: 0.75,
        segments: 16,
        substeps: 6,
        material: "brick",
      },
    },
    // Soft corner that “slices” off and bounces gently (hidden until the cut).
    corner: {
      transform: { position: [0.32, 0.55, 0.16] },
      mesh: mesh({ rounded_box: { size: [0.14, 0.14, 0.14], radius: 0.02 } }, { material: "brick" }),
      body: {
        type: "dynamic",
        mass: 0.18,
        bounce: 0.65,
        friction: 0.4,
        start: slice,
        velocity: [1.6, 2.0, 0.7],
        spin: [120, 80, -60],
        shape: { box: { size: [0.14, 0.14, 0.14] } },
      },
      soft: { preset: "jelly", compliance: 0.018, damping: 0.1, thickness: 0.05, bulge: 0.7, segments: 12 },
    },
    trowel: {
      transform: { position: [-0.9, 0.85, 0.15], rotation: [0, 0, -35] },
      mesh: mesh({ box: { size: [0.55, 0.04, 0.22] } }, { material: "steel" }),
      body: { type: "kinematic", shape: { box: { size: [0.55, 0.04, 0.22] } }, friction: 0.4 },
    },
    handle: {
      parent: "trowel",
      transform: { position: [-0.32, 0.02, 0], rotation: [0, 0, 8] },
      mesh: mesh({ cylinder: { radius: 0.028, height: 0.28 } }, { material: "oak" }),
    },
  };

  return defineScene({
    version: "0.1",
    meta: {
      title: "Jelly Brick",
      description: SCENE_CARDS[1].description,
    },
    canvas: { width: 1280, height: 720, fps: 30 },
    camera: { position: [1.8, 1.35, 3.2], target: [0, 0.45, 0], fov: 38 },
    lighting: sharedLighting,
    environment: sharedEnv,
    post: { ...sharedPost, bloom: pass === "pbr" ? 0.12 : 0.04 },
    physics: { gravity: [0, -9.81, 0], ground: 0 },
    materials,
    nodes,
    timeline: {
      duration: 5,
      loop: "once",
      tracks: {
        tap_pos: track("trowel", "position", [
          key(0, [-0.9, 0.85, 0.15]),
          key(tap, [0.05, 0.62, 0.05], "ease_in_out_cubic"),
          key(tap + 0.25, [-0.15, 0.78, 0.1], "ease_out_cubic"),
          key(slice - 0.2, [0.45, 0.72, 0.18], "ease_in_out_sine"),
          key(slice, [0.22, 0.48, 0.1], "ease_in_cubic"),
          key(slice + 0.5, [0.7, 0.9, 0.25], "ease_out_cubic"),
          key(5, [0.9, 1.0, 0.3]),
        ]),
        tap_rot: track("trowel", "rotation", [
          key(0, [0, 0, -35]),
          key(tap, [12, 0, -8], "ease_in_out_cubic"),
          key(tap + 0.25, [0, 0, -20], "ease_out_cubic"),
          key(slice, [25, -10, 15], "ease_in_cubic"),
          key(slice + 0.5, [5, 0, -10], "ease_out_cubic"),
          key(5, [0, 0, -15]),
        ]),
        // Extra squash jiggle on the brick after the tap.
        jiggle: track("brick", "scale", [
          key(0, [1, 1, 1]),
          key(tap, [1, 1, 1]),
          key(tap + 0.08, [1.12, 0.78, 1.1], "ease_out_cubic"),
          key(tap + 0.22, [0.94, 1.12, 0.96], { spring: { stiffness: 120, damping: 8 } }),
          key(tap + 0.55, [1.04, 0.94, 1.02], { spring: { stiffness: 90, damping: 10 } }),
          key(tap + 0.95, [1, 1, 1], { spring: { stiffness: 70, damping: 12 } }),
          key(slice, [1, 1, 1]),
          key(slice + 0.1, [1.08, 0.85, 1.06], "ease_out_cubic"),
          key(slice + 0.45, [1, 1, 1], { spring: { stiffness: 80, damping: 9 } }),
        ]),
        corner_vis: track("corner", "opacity", [
          key(0, 0),
          key(slice - 0.01, 0),
          key(slice, 1),
        ]),
      },
    },
  });
}

/** Crystal Droplet: refractive water becomes clinking crystal shards. */
export function buildDropletScene(pass: RenderPass = "pbr"): Scene {
  const materials = pickMaterials(["mirror", "copper", "water"], pass);
  const impact = 1.35;
  const nodes: Record<string, Node> = {
    ...studioShell(pass, "mirror", 0),
    pool: {
      transform: { position: [0, 0.02, 0] },
      mesh: mesh({ cylinder: { radius: 1.35, height: 0.04, segments: 48 } }, { material: "mirror" }),
      body: { type: "static", shape: { box: { size: [2.6, 0.04, 2.6] } }, friction: 0.15, bounce: 0.2 },
    },
    rim: {
      transform: { position: [0, 0.05, 0] },
      mesh: mesh({ torus: { radius: 1.35, tube: 0.04 } }, { material: "copper" }),
    },
    spout: {
      transform: { position: [0, 2.15, -0.85], rotation: [55, 0, 0] },
      mesh: mesh({ cylinder: { radius: 0.07, height: 0.55 } }, { material: "copper" }),
    },
    spout_lip: {
      transform: { position: [0, 1.88, -0.55], rotation: [90, 0, 0] },
      mesh: mesh({ cylinder: { radius: 0.09, height: 0.06 } }, { material: "copper" }),
    },
    // Shatter only expands boxes; a rounded cube reads as a fat droplet in flight.
    droplet: {
      transform: { position: [0, 1.75, -0.35] },
      mesh: mesh({ box: { size: [0.28, 0.34, 0.28] } }, { material: "water" }),
      shatter: { start: impact, pieces: [4, 4, 4], speed: 3.2, from: [0, -0.2, 0], spin: 180 },
    },
  };

  return defineScene({
    version: "0.1",
    meta: {
      title: "Crystal Droplet",
      description: SCENE_CARDS[2].description,
    },
    canvas: { width: 1280, height: 720, fps: 30 },
    camera: { position: [2.0, 1.55, 3.6], target: [0, 0.5, -0.1], fov: 36 },
    lighting: {
      ...sharedLighting,
      lights: {
        ...sharedLighting.lights,
        key: {
          directional: {
            direction: [-0.35, -0.75, -0.55],
            intensity: 2.1,
            color: "#ffe8d4",
            cast_shadows: true,
          },
        },
        pool_fill: {
          point: {
            position: [0, 0.4, 0],
            intensity: 1.4,
            color: "#88b8e8",
            range: 4,
          },
        },
      },
    } satisfies Lighting,
    environment: {
      ...sharedEnv,
      background: { radial_gradient: { inner: "#1a2434", outer: "#070a10" } },
      fog: { color: "#0a1018", density: 0.05 },
    } satisfies Environment,
    post: { ...sharedPost, bloom: pass === "pbr" ? 0.35 : 0.06, exposure: 0.88 },
    physics: { gravity: [0, -9.81, 0], ground: 0 },
    materials: {
      ...materials,
      // After shatter, chunks read as crystal rather than water.
      water: pass === "pbr"
        ? { preset: "glass", color: "#c8e4ff", roughness: 0.03 }
        : materialFor("water", pass),
    },
    nodes,
    timeline: {
      duration: 5,
      loop: "once",
      tracks: {
        fall: track("droplet", "position", [
          key(0, [0, 1.75, -0.35]),
          key(0.2, [0, 1.75, -0.35]),
          key(impact, [0, 0.22, 0], "ease_in_cubic"),
        ]),
        stretch: track("droplet", "scale", [
          key(0, [1, 1, 1]),
          key(impact - 0.15, [0.92, 1.18, 0.92], "ease_in_sine"),
          key(impact, [1.15, 0.7, 1.15], "ease_in_cubic"),
        ]),
      },
    },
  });
}

/** Melting Brass: tongs lift a padlock that drapes like warm taffy. */
export function buildBrassScene(pass: RenderPass = "pbr"): Scene {
  const materials = pickMaterials(["ceramic", "brass", "steel"], pass);
  const lift = 0.9;
  const melt = 1.35;
  const nodes: Record<string, Node> = {
    ...studioShell(pass, "ceramic", 0),
    dish: {
      transform: { position: [0, 0.08, 0] },
      mesh: mesh({ cylinder: { radius: 0.55, height: 0.1, segments: 32 } }, { material: "ceramic" }),
      body: { type: "static", shape: { box: { size: [1.1, 0.1, 1.1] } }, friction: 0.8 },
    },
    dish_inner: {
      transform: { position: [0, 0.12, 0] },
      mesh: mesh({ cylinder: { radius: 0.48, height: 0.02, segments: 32 } }, { material: "ceramic" }),
    },
    // Rigid lock visible until melt begins.
    lock_body: {
      transform: { position: [0, 0.28, 0] },
      mesh: mesh({ rounded_box: { size: [0.28, 0.32, 0.12], radius: 0.02 } }, { material: "brass" }),
    },
    lock_shackle: {
      transform: { position: [0, 0.52, 0], rotation: [90, 0, 0] },
      mesh: mesh({ torus: { radius: 0.1, tube: 0.028 } }, { material: "brass" }),
    },
    key: {
      transform: { position: [0.22, 0.22, 0.18], rotation: [0, 25, 90] },
      mesh: mesh({ box: { size: [0.22, 0.04, 0.02] } }, { material: "brass" }),
    },
    tongs: {
      transform: { position: [0, 1.1, 0.35], rotation: [-25, 0, 0] },
    },
    tong_l: {
      parent: "tongs",
      transform: { position: [-0.06, 0, 0], rotation: [0, 0, 8] },
      mesh: mesh({ box: { size: [0.04, 0.55, 0.03] } }, { material: "steel" }),
      body: { type: "kinematic", shape: { box: { size: [0.04, 0.55, 0.03] } } },
    },
    tong_r: {
      parent: "tongs",
      transform: { position: [0.06, 0, 0], rotation: [0, 0, -8] },
      mesh: mesh({ box: { size: [0.04, 0.55, 0.03] } }, { material: "steel" }),
      body: { type: "kinematic", shape: { box: { size: [0.04, 0.55, 0.03] } } },
    },
    tong_tip_l: {
      parent: "tong_l",
      transform: { position: [0, -0.32, 0] },
      mesh: mesh({ box: { size: [0.05, 0.08, 0.04] } }, { material: "steel" }),
    },
    tong_tip_r: {
      parent: "tong_r",
      transform: { position: [0, -0.32, 0] },
      mesh: mesh({ box: { size: [0.05, 0.08, 0.04] } }, { material: "steel" }),
    },
    // Soft brass cloth that drapes once the melt starts.
    melt_sheet: {
      transform: { position: [0, 0.55, 0], rotation: [-90, 0, 0] },
      cloth: {
        size: [0.42, 0.55],
        segments: [14, 16],
        preset: "silk",
        stretch: 0.002,
        bend: 0.08,
        mass: 0.35,
        damping: 0.35,
        thickness: 0.02,
        start: melt,
        material: "brass",
        pins: [
          { edge: "top_corners", node: "tongs" },
          { uv: [0.5, 0], node: "tongs" },
        ],
      },
    },
  };

  return defineScene({
    version: "0.1",
    meta: {
      title: "Melting Brass",
      description: SCENE_CARDS[3].description,
    },
    canvas: { width: 1280, height: 720, fps: 30 },
    camera: { position: [1.7, 1.25, 3.0], target: [0, 0.55, 0], fov: 36 },
    lighting: sharedLighting,
    environment: sharedEnv,
    post: { ...sharedPost, bloom: pass === "pbr" ? 0.28 : 0.05, exposure: 1.0 },
    physics: { gravity: [0, -9.81, 0], ground: 0 },
    materials,
    nodes,
    timeline: {
      duration: 5.5,
      loop: "once",
      tracks: {
        tongs_down: track("tongs", "position", [
          key(0, [0, 1.1, 0.35]),
          key(lift, [0, 0.72, 0.05], "ease_in_out_cubic"),
          key(melt, [0, 0.68, 0], "ease_in_out_sine"),
          key(melt + 1.2, [0, 1.35, 0], "ease_in_out_cubic"),
          key(5.5, [0, 1.45, 0.05]),
        ]),
        tongs_rot: track("tongs", "rotation", [
          key(0, [-25, 0, 0]),
          key(lift, [-5, 0, 0], "ease_in_out_cubic"),
          key(melt + 1.2, [8, 0, 0], "ease_in_out_cubic"),
          key(5.5, [5, 0, 0]),
        ]),
        grip_l: track("tong_l", "rotation", [
          key(0, [0, 0, 18]),
          key(lift - 0.15, [0, 0, 18]),
          key(lift, [0, 0, 4], "ease_in_out_cubic"),
          key(5.5, [0, 0, 4]),
        ]),
        grip_r: track("tong_r", "rotation", [
          key(0, [0, 0, -18]),
          key(lift - 0.15, [0, 0, -18]),
          key(lift, [0, 0, -4], "ease_in_out_cubic"),
          key(5.5, [0, 0, -4]),
        ]),
        hide_lock: track("lock_body", "opacity", [
          key(0, 1),
          key(melt - 0.05, 1),
          key(melt + 0.05, 0),
        ]),
        hide_shackle: track("lock_shackle", "opacity", [
          key(0, 1),
          key(melt - 0.05, 1),
          key(melt + 0.05, 0),
        ]),
        hide_key: track("key", "opacity", [
          key(0, 1),
          key(melt - 0.05, 1),
          key(melt + 0.05, 0),
        ]),
        lock_lift: track("lock_body", "position", [
          key(0, [0, 0.28, 0]),
          key(lift, [0, 0.28, 0]),
          key(melt, [0, 0.42, 0], "ease_in_out_sine"),
        ]),
        shackle_lift: track("lock_shackle", "position", [
          key(0, [0, 0.52, 0]),
          key(lift, [0, 0.52, 0]),
          key(melt, [0, 0.66, 0], "ease_in_out_sine"),
        ]),
        key_lift: track("key", "position", [
          key(0, [0.22, 0.22, 0.18]),
          key(lift, [0.22, 0.22, 0.18]),
          key(melt, [0.22, 0.36, 0.18], "ease_in_out_sine"),
        ]),
      },
    },
  });
}

const BUILDERS: Record<InvertedSceneId, (pass?: RenderPass) => Scene> = {
  anvil: buildAnvilScene,
  jelly: buildJellyScene,
  droplet: buildDropletScene,
  brass: buildBrassScene,
};

export function buildInvertedScene(id: InvertedSceneId, pass: RenderPass = "pbr"): Scene {
  return BUILDERS[id](pass);
}

/** Material / environment patches for live PBR · Clay · Wireframe switching. */
export function patchesForPass(pass: RenderPass): PatchOp[] {
  const ops: PatchOp[] = ALL_MATS.map((name) => ({
    op: "add",
    path: `/materials/${name}`,
    value: materialFor(name, pass),
  }));
  ops.push({
    op: "add",
    path: "/environment/background",
    value:
      pass === "wireframe"
        ? { linear_gradient: { from: "#0b1017", to: "#151f2b", angle: 180 } }
        : pass === "clay"
          ? { radial_gradient: { inner: "#3a404c", outer: "#1a1e26" } }
          : { radial_gradient: { inner: "#2a3344", outer: "#0c1018" } },
  });
  ops.push({
    op: "add",
    path: "/post/bloom",
    value: pass === "pbr" ? 0.2 : 0.04,
  });
  ops.push({
    op: "add",
    path: "/post/exposure",
    value: pass === "clay" ? 0.88 : 0.95,
  });
  return ops;
}

export function scenesExport() {
  return {
    default: DEFAULT_SCENE,
    list: SCENE_CARDS.map((card) => ({
      id: card.id,
      label: card.label,
      description: card.description,
      scene: buildInvertedScene(card.id, "pbr"),
    })),
  };
}
