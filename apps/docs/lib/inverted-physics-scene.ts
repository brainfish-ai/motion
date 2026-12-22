/**
 * Four “inverted physics” showcase scenes for /demos/inverted-physics:
 * heavy iron shatters, a brick jiggles like jelly, a water droplet crystallises,
 * and solid brass drapes like warm taffy — all live in the physics WebGL bundle.
 *
 * Staging uses the modelling-kit cyclorama (seamless studio cove) so there is
 * no hard wall seam. Shatter is authored as irregular faceted shards because
 * the engine’s `shatter` expander only emits a uniform box grid.
 */
import {
  defineScene,
  key,
  mesh,
  track,
  type Environment,
  type Material,
  type Node,
  type PatchOp,
  type Scene,
  type Vec3,
} from "@motion-sdk/scene";
import { cycloramaNode, studio } from "@motion-sdk/scene/kits";
import {
  box as polyBox,
  eulerDeg,
  lathe,
  mat4Mul,
  merge,
  modelMesh,
  transform as xformPoly,
  translation,
  type Poly,
  type V3,
} from "@motion-sdk/scene/model";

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
  position: [2.55, 1.7, 4.35] as Vec3,
  target: [0, 0.55, 0] as Vec3,
  fov: 36,
};

export const INVERTED_ORBIT = {
  ...ORBIT,
  minDistance: 1.2,
  maxDistance: 9,
  maxPolar: 88,
};

export const INVERTED_VIEWS = [
  { label: "Overview", position: [2.55, 1.7, 4.35] as Vec3, target: [0, 0.55, 0] as Vec3, fov: 36 },
  { label: "Hero", position: [1.15, 1.0, 2.55] as Vec3, target: [0, 0.5, 0] as Vec3, fov: 34 },
  { label: "Low", position: [1.7, 0.42, 3.3] as Vec3, target: [0, 0.32, 0] as Vec3, fov: 38 },
  { label: "Side", position: [4.1, 1.05, 0.15] as Vec3, target: [0, 0.5, 0] as Vec3, fov: 36 },
];

type MatName =
  | "oak" | "iron" | "glass" | "brick" | "mortar" | "stone" | "steel"
  | "copper" | "mirror" | "slate" | "crystal" | "brass" | "ceramic"
  | "water" | "studio_backdrop" | "wood_handle" | "keyhole";

const ALL_MATS: MatName[] = [
  "oak", "iron", "glass", "brick", "mortar", "stone", "steel",
  "copper", "mirror", "slate", "crystal", "brass", "ceramic",
  "water", "studio_backdrop", "wood_handle", "keyhole",
];

function materialFor(name: MatName, pass: RenderPass): Material {
  if (pass === "clay") {
    const clay: Record<MatName, Material> = {
      oak: { color: "#c4b7a6", roughness: 0.88 },
      iron: { color: "#b0a89c", roughness: 0.7 },
      glass: { color: "#d8d2c8", roughness: 0.35 },
      brick: { color: "#c9a090", roughness: 0.82 },
      mortar: { color: "#b8b2a8", roughness: 0.9 },
      stone: { color: "#b8b2a8", roughness: 0.9 },
      steel: { color: "#c8c4bc", roughness: 0.55 },
      copper: { color: "#c9a088", roughness: 0.62 },
      mirror: { color: "#a8b0bc", roughness: 0.28 },
      slate: { color: "#8a9098", roughness: 0.75 },
      crystal: { color: "#d0d6de", roughness: 0.32 },
      brass: { color: "#d2b48a", roughness: 0.48 },
      ceramic: { color: "#d8d2c8", roughness: 0.78 },
      water: { color: "#b8c8d8", roughness: 0.25 },
      studio_backdrop: { color: "#9aa0a8", roughness: 0.95 },
      wood_handle: { color: "#c4b7a6", roughness: 0.85 },
      keyhole: { color: "#6a6460", roughness: 0.9 },
    };
    return clay[name];
  }
  if (pass === "wireframe") {
    const wire = (color: `#${string}`): Material => ({ color, roughness: 0.85, wireframe: true });
    const colors: Record<MatName, `#${string}`> = {
      oak: "#e8c48a", iron: "#9aa8bc", glass: "#a8e8ff", brick: "#e88868",
      mortar: "#d0ccc4", stone: "#c8c4bc", steel: "#d0d8e8", copper: "#e8a068",
      mirror: "#88c8ff", slate: "#a0b0c8", crystal: "#c0e8ff", brass: "#f0c868",
      ceramic: "#e8e0d4", water: "#68c8ff", studio_backdrop: "#8898a8",
      wood_handle: "#e0b878", keyhole: "#888078",
    };
    return wire(colors[name]);
  }
  const pbr: Record<MatName, Material> = {
    oak: {
      color: "#7a4a22",
      roughness: 0.58,
      surface: { pattern: "noise", color: "#3d220e", scale: 9.5, contrast: 0.82, bump: 0.7 },
    },
    iron: {
      color: "#2c3036",
      metalness: 0.96,
      roughness: 0.42,
      surface: { pattern: "noise", color: "#15181c", scale: 3.4, contrast: 0.55, bump: 0.55 },
    },
    glass: {
      preset: "glass",
      color: "#f2fbff",
      roughness: 0.02,
      ior: 1.52,
      clearcoat: 1,
      clearcoat_roughness: 0.04,
    },
    brick: {
      color: "#a03c28",
      roughness: 0.86,
      surface: { pattern: "stucco", color: "#6e2418", scale: 0.42, contrast: 0.62, bump: 0.7 },
    },
    mortar: { color: "#c4bbb0", roughness: 0.95 },
    stone: {
      color: "#7a7570",
      roughness: 0.9,
      surface: { pattern: "noise", color: "#55514c", scale: 2.4, contrast: 0.45, bump: 0.45 },
    },
    steel: { preset: "chrome", color: "#d5dde8", roughness: 0.18 },
    copper: { preset: "brushed_metal", color: "#b87333", roughness: 0.34, metalness: 1 },
    mirror: { color: "#070b12", metalness: 1, roughness: 0.035 },
    slate: {
      color: "#1a222c",
      metalness: 0.35,
      roughness: 0.22,
      surface: { pattern: "noise", color: "#0c1218", scale: 1.8, contrast: 0.35, bump: 0.25 },
    },
    crystal: {
      preset: "glass",
      color: "#e8f4ff",
      roughness: 0.025,
      ior: 1.55,
      clearcoat: 1,
      clearcoat_roughness: 0.02,
    },
    brass: { preset: "gold", color: "#c9a227", roughness: 0.22 },
    ceramic: { preset: "ceramic", color: "#ebe4d8", roughness: 0.32 },
    water: { preset: "glass", color: "#9ed0ea", roughness: 0.015, ior: 1.33 },
    studio_backdrop: { color: "#d8d4ce", roughness: 0.94, metalness: 0, specular: 0.22 },
    wood_handle: {
      color: "#6b3f1f",
      roughness: 0.7,
      surface: { pattern: "noise", color: "#3e2210", scale: 5.5, contrast: 0.55, bump: 0.4 },
    },
    keyhole: { color: "#1a1410", roughness: 0.85, metalness: 0.4 },
  };
  return pbr[name];
}

function pickMaterials(names: MatName[], pass: RenderPass): Record<string, Material> {
  const out: Record<string, Material> = {};
  for (const name of names) out[name] = materialFor(name, pass);
  return out;
}

/** Deterministic 0..1 noise from an integer seed. */
function rnd(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Irregular tetrahedron / wedge — reads as a jagged crystal or iron shard. */
function jaggedShard(seed: number, size: number): Poly {
  const s = size;
  const jitter = (i: number, axis: number) => (rnd(seed * 17 + i * 3 + axis) - 0.5) * s * 0.55;
  const verts: V3[] = [
    [s * 0.9 + jitter(0, 0), s * 0.55 + jitter(0, 1), jitter(0, 2)],
    [-s * 0.55 + jitter(1, 0), s * 0.35 + jitter(1, 1), s * 0.7 + jitter(1, 2)],
    [-s * 0.35 + jitter(2, 0), -s * 0.7 + jitter(2, 1), -s * 0.15 + jitter(2, 2)],
    [s * 0.15 + jitter(3, 0), -s * 0.25 + jitter(3, 1), -s * 0.85 + jitter(3, 2)],
  ];
  // Stretch one axis so fragments look angular rather than regular.
  const sx = 0.7 + rnd(seed + 40) * 1.1;
  const sy = 0.55 + rnd(seed + 41) * 1.2;
  const sz = 0.65 + rnd(seed + 42) * 1.0;
  const stretched: V3[] = verts.map(([x, y, z]) => [x * sx, y * sy, z * sz]);
  const faces = [[0, 1, 2], [0, 2, 3], [0, 3, 1], [1, 3, 2]];
  const rot = eulerDeg([
    rnd(seed + 50) * 360,
    rnd(seed + 51) * 360,
    rnd(seed + 52) * 360,
  ]);
  return xformPoly({ verts: stretched, faces }, rot);
}

function copperSpoutPoly(): Poly {
  // Curved gooseneck: lofted rings approximated by a bent lathe tube + lip.
  const neck = lathe(
    [
      [0.055, 0],
      [0.06, 0.05],
      [0.058, 0.35],
      [0.05, 0.55],
      [0.045, 0.7],
    ],
    { segments: 20 },
  );
  const bend = xformPoly(neck, mat4Mul(eulerDeg([55, 0, 0]), translation([0, 0, 0])));
  const lip = xformPoly(
    lathe(
      [
        [0.02, 0],
        [0.07, 0.01],
        [0.085, 0.035],
        [0.06, 0.05],
        [0.03, 0.055],
      ],
      { segments: 18 },
    ),
    mat4Mul(eulerDeg([90, 0, 0]), translation([0, 0.12, 0.42])),
  );
  const mount = xformPoly(
    lathe(
      [
        [0.08, 0],
        [0.1, 0.04],
        [0.1, 0.18],
        [0.08, 0.22],
      ],
      { segments: 16 },
    ),
    translation([0, 0.55, -0.15]),
  );
  return merge(bend, lip, mount);
}

function keyPoly(): Poly {
  const bow = lathe(
    [
      [0.01, 0],
      [0.055, 0.01],
      [0.06, 0.04],
      [0.055, 0.07],
      [0.02, 0.08],
      [0.015, 0.1],
    ],
    { segments: 14 },
  );
  const shaft = xformPoly(polyBox([0.2, 0.028, 0.018]), translation([0.14, 0.04, 0]));
  const bit1 = xformPoly(polyBox([0.04, 0.05, 0.016]), translation([0.22, 0.01, 0]));
  const bit2 = xformPoly(polyBox([0.03, 0.035, 0.016]), translation([0.27, 0.005, 0]));
  return merge(bow, shaft, bit1, bit2);
}

type StudioTone = "white" | "grey" | "charcoal" | "black";

function studioStage(pass: RenderPass, tone: StudioTone, backdrop: `#${string}`, size = 1.15) {
  const st = studio({
    tone,
    color: backdrop,
    size,
    intensity: pass === "pbr" ? 1.05 : 0.9,
    exposure: pass === "clay" ? -0.85 : -0.95,
    cyclorama: { width: 16, front: 8, back: 4.2, height: 6, radius: 2.6, segments: 24 },
    id: "studio",
  });
  // Soft key/rim already in studio(); keep shadows soft and grounded.
  st.lighting.shadows = { softness: 2.4, strength: 0.95, cascades: 2, distance: 24 };
  st.post = {
    ...st.post,
    tone_mapping: "aces",
    exposure: pass === "clay" ? 0.9 : 1.02,
    bloom: pass === "pbr" ? 0.16 : 0.04,
    bloom_threshold: 1.35,
    vignette: 0.22,
    msaa: 4,
    grade: { contrast: 1.05, saturation: pass === "pbr" ? 1.06 : 0.92, temperature: 0.02 },
  };
  if (pass === "wireframe") {
    st.environment = {
      background: { linear_gradient: { from: "#0b1017", to: "#151f2b", angle: 180 } },
      reflections: "studio",
    } satisfies Environment;
  }
  st.materials.studio_backdrop = materialFor("studio_backdrop", pass);
  st.materials.studio_backdrop = {
    ...st.materials.studio_backdrop,
    color: pass === "pbr" ? backdrop : materialFor("studio_backdrop", pass).color,
  };
  st.nodes.studio_cyclorama = cycloramaNode({
    width: 16 * size,
    front: 8 * size,
    back: 4.2 * size,
    height: 6 * size,
    radius: 2.6 * size,
    segments: 24,
    material: "studio_backdrop",
  });
  return st;
}

/** Invisible physics ground that matches the cyclorama floor. */
function groundBody(): Node {
  return {
    transform: { position: [0, -0.01, 0], rotation: [-90, 0, 0] },
    opacity: 0,
    mesh: mesh({ plane: { size: [12, 12] } }, {
      material: "studio_backdrop",
      cast_shadows: false,
      receive_shadows: false,
    }),
    body: { type: "static", friction: 0.9, bounce: 0.04 },
  };
}

function shardBurst(
  prefix: string,
  count: number,
  origin: Vec3,
  at: number,
  material: string,
  opts: { size?: number; speed?: number; seed?: number } = {},
): Record<string, Node> {
  const nodes: Record<string, Node> = {};
  const base = opts.size ?? 0.1;
  const speed = opts.speed ?? 4.2;
  const seed0 = opts.seed ?? 7;
  for (let i = 0; i < count; i++) {
    const u = rnd(seed0 + i * 3);
    const v = rnd(seed0 + i * 3 + 1);
    const w = rnd(seed0 + i * 3 + 2);
    const yaw = u * Math.PI * 2;
    const pitch = (v - 0.35) * 1.4;
    const dir: Vec3 = [
      Math.cos(pitch) * Math.cos(yaw),
      Math.sin(pitch) + 0.35,
      Math.cos(pitch) * Math.sin(yaw),
    ];
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const vx = (dir[0] / len) * speed * (0.65 + w);
    const vy = (dir[1] / len) * speed * (0.75 + u * 0.5);
    const vz = (dir[2] / len) * speed * (0.65 + v);
    const size = base * (0.55 + rnd(seed0 + i + 90) * 1.15);
    const offset: Vec3 = [
      origin[0] + (u - 0.5) * 0.22,
      origin[1] + (v - 0.3) * 0.18,
      origin[2] + (w - 0.5) * 0.22,
    ];
    nodes[`${prefix}_${i}`] = {
      transform: {
        position: offset,
        rotation: [rnd(seed0 + i + 10) * 180, rnd(seed0 + i + 11) * 180, rnd(seed0 + i + 12) * 180],
      },
      // Hidden until the impact beat — otherwise the pile sits visible at t=0.
      opacity: 0,
      mesh: modelMesh(jaggedShard(seed0 + i, size), {
        name: `${prefix}_${i}`,
        material,
        cast_shadows: true,
        crease: 45,
        quantize: true,
      }),
      body: {
        type: "dynamic",
        mass: 0.08 + size * 1.4,
        bounce: 0.28,
        friction: 0.45,
        start: at,
        velocity: [vx, vy, vz],
        spin: [
          (rnd(seed0 + i + 20) - 0.5) * 520,
          (rnd(seed0 + i + 21) - 0.5) * 480,
          (rnd(seed0 + i + 22) - 0.5) * 500,
        ],
        collider: "convex",
      },
    };
  }
  return nodes;
}

/** Opacity tracks that reveal a shardBurst at `at`. */
function shardRevealTracks(prefix: string, count: number, at: number): Record<string, ReturnType<typeof track>> {
  const tracks: Record<string, ReturnType<typeof track>> = {};
  for (let i = 0; i < count; i++) {
    tracks[`show_${prefix}_${i}`] = track(`${prefix}_${i}`, "opacity", [
      key(0, 0),
      key(at - 0.01, 0),
      key(at, 1),
    ]);
  }
  return tracks;
}

/** Shattering Anvil: iron anvil explodes on a clear glass marble. */
export function buildAnvilScene(pass: RenderPass = "pbr"): Scene {
  const backdrop = "#e4dfd6";
  const st = studioStage(pass, "white", backdrop, 1.2);
  const materials = {
    ...st.materials,
    ...pickMaterials(["oak", "iron", "glass", "studio_backdrop"], pass),
  };
  const impact = 1.12;
  // Blacksmith anvil silhouette: horn, face, waist, flared foot — drops as one unit.
  const anvilParts: Record<string, Node> = {
    anvil: { transform: { position: [0, 1.72, 0] } },
    // Flat working face
    face: {
      parent: "anvil",
      transform: { position: [0.0, 0.3, 0] },
      mesh: mesh({ box: { size: [0.62, 0.09, 0.34] } }, { material: "iron" }),
    },
    // Hardy hole heel block
    heel: {
      parent: "anvil",
      transform: { position: [-0.32, 0.28, 0] },
      mesh: mesh({ box: { size: [0.2, 0.13, 0.32] } }, { material: "iron" }),
    },
    // Tapered horn (three steps → tip)
    horn_a: {
      parent: "anvil",
      transform: { position: [0.4, 0.27, 0], rotation: [0, 0, -5] },
      mesh: mesh({ box: { size: [0.26, 0.11, 0.2] } }, { material: "iron" }),
    },
    horn_b: {
      parent: "anvil",
      transform: { position: [0.6, 0.24, 0], rotation: [0, 0, -9] },
      mesh: mesh({ box: { size: [0.2, 0.085, 0.13] } }, { material: "iron" }),
    },
    horn_tip: {
      parent: "anvil",
      transform: { position: [0.76, 0.21, 0], rotation: [0, 0, -14] },
      mesh: mesh({ box: { size: [0.16, 0.055, 0.07] } }, { material: "iron" }),
    },
    // Narrow waist under the face
    waist: {
      parent: "anvil",
      transform: { position: [-0.02, 0.08, 0] },
      mesh: mesh({ box: { size: [0.24, 0.3, 0.18] } }, { material: "iron" }),
    },
    // Flared base / foot
    base: {
      parent: "anvil",
      transform: { position: [0, -0.14, 0] },
      mesh: mesh({ box: { size: [0.52, 0.12, 0.4] } }, { material: "iron" }),
    },
    foot: {
      parent: "anvil",
      transform: { position: [0, -0.24, 0] },
      mesh: mesh({ box: { size: [0.72, 0.08, 0.52] } }, { material: "iron" }),
    },
  };

  const nodes: Record<string, Node> = {
    ...st.nodes,
    ground: groundBody(),
    // Oak workbench: thick top + apron rails + legs (grained oak material).
    bench_top: {
      transform: { position: [0, 0.38, 0] },
      mesh: mesh({ box: { size: [2.5, 0.1, 1.35] } }, { material: "oak" }),
      body: { type: "static", shape: { box: { size: [2.5, 0.1, 1.35] } }, friction: 0.92 },
    },
    bench_apron_f: {
      transform: { position: [0, 0.28, 0.58] },
      mesh: mesh({ box: { size: [2.35, 0.12, 0.08] } }, { material: "oak" }),
    },
    bench_apron_b: {
      transform: { position: [0, 0.28, -0.58] },
      mesh: mesh({ box: { size: [2.35, 0.12, 0.08] } }, { material: "oak" }),
    },
    bench_leg_fl: {
      transform: { position: [-1.05, 0.14, 0.52] },
      mesh: mesh({ box: { size: [0.12, 0.28, 0.12] } }, { material: "oak" }),
    },
    bench_leg_fr: {
      transform: { position: [1.05, 0.14, 0.52] },
      mesh: mesh({ box: { size: [0.12, 0.28, 0.12] } }, { material: "oak" }),
    },
    bench_leg_bl: {
      transform: { position: [-1.05, 0.14, -0.52] },
      mesh: mesh({ box: { size: [0.12, 0.28, 0.12] } }, { material: "oak" }),
    },
    bench_leg_br: {
      transform: { position: [1.05, 0.14, -0.52] },
      mesh: mesh({ box: { size: [0.12, 0.28, 0.12] } }, { material: "oak" }),
    },
    marble: {
      transform: { position: [0, 0.58, 0.05] },
      mesh: mesh({ sphere: { radius: 0.13 } }, { material: "glass" }),
      body: {
        type: "dynamic",
        mass: 48,
        bounce: 0.06,
        friction: 0.28,
        shape: { sphere: { radius: 0.13 } },
        start: 0,
      },
    },
    ...anvilParts,
    ...shardBurst("shard", 22, [0, 0.78, 0], impact, "iron", { size: 0.11, speed: 5.4, seed: 19 }),
  };

  const hideAnvil: Record<string, ReturnType<typeof track>> = {};
  for (const id of Object.keys(anvilParts)) {
    if (id === "anvil") continue;
    hideAnvil[`hide_${id}`] = track(id, "opacity", [
      key(0, 1),
      key(impact - 0.01, 1),
      key(impact, 0),
    ]);
  }

  return defineScene({
    version: "0.1",
    meta: {
      title: "Shattering Anvil",
      description: SCENE_CARDS[0].description,
    },
    canvas: { width: 1280, height: 720, fps: 30 },
    camera: { ...ORBIT },
    lighting: st.lighting,
    environment: st.environment,
    post: { ...st.post, bloom: pass === "pbr" ? 0.2 : 0.04 },
    physics: { gravity: [0, -9.81, 0], ground: 0 },
    materials,
    nodes,
    timeline: {
      duration: 5,
      loop: "once",
      tracks: {
        drop: track("anvil", "position", [
          key(0, [0, 1.72, 0]),
          key(impact, [0, 0.72, 0], "ease_in_cubic"),
        ]),
        tip: track("anvil", "rotation", [
          key(0, [0, 8, -4]),
          key(impact, [6, 0, 2], "ease_in_sine"),
        ]),
        ...hideAnvil,
        ...shardRevealTracks("shard", 22, impact),
      },
    },
  });
}

/** Jelly Brick: weathered clay brick jiggles under a steel trowel. */
export function buildJellyScene(pass: RenderPass = "pbr"): Scene {
  const backdrop = "#c8cbcf";
  const st = studioStage(pass, "grey", backdrop, 1.05);
  const materials = {
    ...st.materials,
    ...pickMaterials(["stone", "brick", "mortar", "steel", "wood_handle", "studio_backdrop"], pass),
  };
  const tap = 0.85;
  const slice = 2.1;
  const nodes: Record<string, Node> = {
    ...st.nodes,
    ground: groundBody(),
    plinth: {
      transform: { position: [0, 0.14, 0] },
      mesh: mesh({ box: { size: [1.7, 0.28, 1.15] } }, { material: "stone" }),
      body: { type: "static", shape: { box: { size: [1.7, 0.28, 1.15] } }, friction: 0.95 },
    },
    // Sharp rectangular terracotta brick — jelly motion from springy scale keys.
    brick: {
      transform: { position: [0, 0.42, 0] },
      mesh: mesh({ rounded_box: { size: [0.6, 0.24, 0.3], radius: 0.006 } }, { material: "brick" }),
      body: {
        type: "dynamic",
        mass: 1.15,
        bounce: 0.55,
        friction: 0.75,
        shape: { box: { size: [0.6, 0.24, 0.3] } },
      },
    },
    frog: {
      parent: "brick",
      transform: { position: [0, 0.115, 0] },
      mesh: mesh({ box: { size: [0.42, 0.022, 0.1] } }, { material: "mortar" }),
    },
    groove_l: {
      parent: "brick",
      transform: { position: [-0.21, 0.01, 0] },
      mesh: mesh({ box: { size: [0.025, 0.18, 0.285] } }, { material: "mortar" }),
    },
    groove_r: {
      parent: "brick",
      transform: { position: [0.21, 0.01, 0] },
      mesh: mesh({ box: { size: [0.025, 0.18, 0.285] } }, { material: "mortar" }),
    },
    corner: {
      transform: { position: [0.35, 0.5, 0.14] },
      opacity: 0,
      mesh: mesh({ rounded_box: { size: [0.14, 0.12, 0.12], radius: 0.006 } }, { material: "brick" }),
      body: {
        type: "dynamic",
        mass: 0.16,
        bounce: 0.62,
        friction: 0.4,
        start: slice,
        velocity: [1.5, 1.9, 0.65],
        spin: [110, 70, -55],
        shape: { box: { size: [0.14, 0.12, 0.12] } },
      },
    },
    // Pointed trowel from primitives: triangular blade + angled neck + wood handle.
    trowel: {
      transform: { position: [-0.95, 0.88, 0.12], rotation: [8, 20, -40] },
      body: { type: "kinematic", shape: { box: { size: [0.55, 0.04, 0.22] } }, friction: 0.4 },
    },
    blade_base: {
      parent: "trowel",
      transform: { position: [0.05, 0, 0] },
      mesh: mesh({ box: { size: [0.22, 0.018, 0.26] } }, { material: "steel" }),
    },
    blade_mid: {
      parent: "trowel",
      transform: { position: [0.22, 0, 0] },
      mesh: mesh({ box: { size: [0.16, 0.016, 0.18] } }, { material: "steel" }),
    },
    blade_tip: {
      parent: "trowel",
      // Cone defaults along +Y; rotate so the point faces +X (blade tip).
      transform: { position: [0.38, 0, 0], rotation: [0, 0, -90] },
      mesh: mesh({ cone: { radius: 0.11, height: 0.22, segments: 4 } }, { material: "steel" }),
    },
    neck: {
      parent: "trowel",
      transform: { position: [-0.16, 0.015, 0], rotation: [0, 0, 28] },
      mesh: mesh({ box: { size: [0.16, 0.032, 0.045] } }, { material: "steel" }),
    },
    handle: {
      parent: "trowel",
      transform: { position: [-0.42, 0.06, 0], rotation: [0, 0, 28] },
      mesh: mesh({ cylinder: { radius: 0.032, height: 0.36, segments: 16 } }, { material: "wood_handle" }),
    },
    ferrule: {
      parent: "trowel",
      transform: { position: [-0.26, 0.035, 0], rotation: [0, 0, 28] },
      mesh: mesh({ cylinder: { radius: 0.036, height: 0.055, segments: 14 } }, { material: "steel" }),
    },
  };

  return defineScene({
    version: "0.1",
    meta: {
      title: "Jelly Brick",
      description: SCENE_CARDS[1].description,
    },
    canvas: { width: 1280, height: 720, fps: 30 },
    camera: { position: [1.85, 1.25, 3.15], target: [0, 0.42, 0], fov: 36 },
    lighting: st.lighting,
    environment: st.environment,
    post: { ...st.post, bloom: pass === "pbr" ? 0.1 : 0.03 },
    physics: { gravity: [0, -9.81, 0], ground: 0 },
    materials,
    nodes,
    timeline: {
      duration: 5,
      loop: "once",
      tracks: {
        tap_pos: track("trowel", "position", [
          key(0, [-0.95, 0.88, 0.12]),
          key(tap, [0.02, 0.58, 0.04], "ease_in_out_cubic"),
          key(tap + 0.25, [-0.18, 0.74, 0.08], "ease_out_cubic"),
          key(slice - 0.2, [0.42, 0.7, 0.16], "ease_in_out_sine"),
          key(slice, [0.2, 0.46, 0.08], "ease_in_cubic"),
          key(slice + 0.5, [0.72, 0.92, 0.22], "ease_out_cubic"),
          key(5, [0.95, 1.0, 0.28]),
        ]),
        tap_rot: track("trowel", "rotation", [
          key(0, [0, 15, -38]),
          key(tap, [14, 5, -6], "ease_in_out_cubic"),
          key(tap + 0.25, [0, 10, -22], "ease_out_cubic"),
          key(slice, [28, -8, 12], "ease_in_cubic"),
          key(slice + 0.5, [6, 0, -12], "ease_out_cubic"),
          key(5, [0, 5, -18]),
        ]),
        jiggle: track("brick", "scale", [
          key(0, [1, 1, 1]),
          key(tap, [1, 1, 1]),
          key(tap + 0.08, [1.14, 0.72, 1.12], "ease_out_cubic"),
          key(tap + 0.22, [0.93, 1.14, 0.95], { spring: { stiffness: 130, damping: 8 } }),
          key(tap + 0.55, [1.05, 0.93, 1.03], { spring: { stiffness: 95, damping: 10 } }),
          key(tap + 0.95, [1, 1, 1], { spring: { stiffness: 75, damping: 12 } }),
          key(slice, [1, 1, 1]),
          key(slice + 0.1, [1.1, 0.82, 1.08], "ease_out_cubic"),
          key(slice + 0.45, [1, 1, 1], { spring: { stiffness: 85, damping: 9 } }),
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
  const backdrop = "#12161e";
  const st = studioStage(pass, "black", backdrop, 1.1);
  // Cooler rim for glass sparkle.
  st.lighting.lights = {
    ...st.lighting.lights,
    studio_rim: {
      spot: {
        color: "#c8e4ff",
        intensity: 6.5,
        position: [1.4, 2.2, -2.4],
        target: [0, 0.6, 0],
        angle: 30,
        penumbra: 0.7,
      },
    },
    pool_fill: {
      point: { position: [0, 0.35, 0], intensity: 1.1, color: "#6a9ec8", range: 3.5 },
    },
  };
  const materials = {
    ...st.materials,
    ...pickMaterials(["slate", "copper", "water", "crystal", "studio_backdrop"], pass),
  };
  const impact = 1.32;
  const spout = copperSpoutPoly();
  const nodes: Record<string, Node> = {
    ...st.nodes,
    ground: groundBody(),
    pool: {
      transform: { position: [0, 0.03, 0] },
      mesh: mesh({ cylinder: { radius: 1.4, height: 0.05, segments: 56 } }, { material: "slate" }),
      body: { type: "static", shape: { box: { size: [2.7, 0.05, 2.7] } }, friction: 0.12, bounce: 0.18 },
    },
    pool_mirror: {
      transform: { position: [0, 0.058, 0] },
      mesh: mesh({ cylinder: { radius: 1.28, height: 0.008, segments: 56 } }, {
        material: "slate",
        cast_shadows: false,
      }),
    },
    spout: {
      transform: { position: [0, 1.85, -0.7], rotation: [0, 0, 0] },
      mesh: modelMesh(spout, {
        name: "copper_spout",
        material: "copper",
        crease: 35,
        quantize: true,
        cast_shadows: true,
      }),
    },
    // Glossy teardrop: capsule body + sphere cap (reads clearly in WebGL2).
    droplet: {
      transform: { position: [0, 1.55, -0.28] },
    },
    drop_body: {
      parent: "droplet",
      transform: { position: [0, 0.02, 0] },
      mesh: mesh({ capsule: { radius: 0.09, length: 0.22 } }, { material: "water" }),
    },
    drop_tip: {
      parent: "droplet",
      transform: { position: [0, -0.12, 0], scale: [0.85, 0.7, 0.85] },
      mesh: mesh({ sphere: { radius: 0.09 } }, { material: "water" }),
    },
    drop_glint: {
      parent: "droplet",
      transform: { position: [0.035, 0.1, 0.06] },
      mesh: mesh({ sphere: { radius: 0.025 } }, {
        material: "crystal",
        cast_shadows: false,
      }),
    },
    ...shardBurst("crystal", 20, [0, 0.22, 0], impact, "crystal", { size: 0.09, speed: 3.6, seed: 41 }),
  };

  return defineScene({
    version: "0.1",
    meta: {
      title: "Crystal Droplet",
      description: SCENE_CARDS[2].description,
    },
    canvas: { width: 1280, height: 720, fps: 30 },
    camera: { position: [2.05, 1.45, 3.55], target: [0, 0.45, -0.05], fov: 34 },
    lighting: st.lighting,
    environment: {
      ...st.environment,
      fog: { color: "#0a0e14", density: 0.04 },
    } satisfies Environment,
    post: { ...st.post, bloom: pass === "pbr" ? 0.32 : 0.05, exposure: 0.92 },
    physics: { gravity: [0, -9.81, 0], ground: 0 },
    materials,
    nodes,
    timeline: {
      duration: 5,
      loop: "once",
      tracks: {
        fall: track("droplet", "position", [
          key(0, [0, 1.55, -0.28]),
          key(0.25, [0, 1.55, -0.28]),
          key(impact, [0, 0.2, 0], "ease_in_cubic"),
        ]),
        stretch: track("droplet", "scale", [
          key(0, [1, 1, 1]),
          key(impact - 0.18, [0.88, 1.2, 0.88], "ease_in_sine"),
          key(impact, [1.25, 0.65, 1.25], "ease_in_cubic"),
        ]),
        hide_drop: track("droplet", "opacity", [
          key(0, 1),
          key(impact - 0.01, 1),
          key(impact, 0),
        ]),
        ...shardRevealTracks("crystal", 20, impact),
      },
    },
  });
}

/** Melting Brass: tongs lift a padlock that drapes like warm taffy. */
export function buildBrassScene(pass: RenderPass = "pbr"): Scene {
  const backdrop = "#ddd8d0";
  const st = studioStage(pass, "white", backdrop, 1.0);
  const materials = {
    ...st.materials,
    ...pickMaterials(["ceramic", "brass", "steel", "keyhole", "studio_backdrop"], pass),
  };
  const lift = 0.9;
  const melt = 1.35;
  const keyMesh = keyPoly();
  const nodes: Record<string, Node> = {
    ...st.nodes,
    ground: groundBody(),
    dish: {
      transform: { position: [0, 0.09, 0] },
      mesh: mesh({ cylinder: { radius: 0.58, height: 0.1, segments: 40 } }, { material: "ceramic" }),
      body: { type: "static", shape: { box: { size: [1.15, 0.1, 1.15] } }, friction: 0.8 },
    },
    dish_inner: {
      transform: { position: [0, 0.13, 0] },
      mesh: mesh({ cylinder: { radius: 0.5, height: 0.02, segments: 40 } }, { material: "ceramic" }),
    },
    lock: { transform: { position: [0, 0.32, 0], scale: [1.25, 1.25, 1.25] } },
    lock_body: {
      parent: "lock",
      transform: { position: [0, 0.12, 0] },
      mesh: mesh({ rounded_box: { size: [0.3, 0.34, 0.14], radius: 0.02 } }, { material: "brass" }),
    },
    // U-shackle: two uprights + crown torus.
    shackle_l: {
      parent: "lock",
      transform: { position: [-0.1, 0.36, 0] },
      mesh: mesh({ cylinder: { radius: 0.028, height: 0.2, segments: 14 } }, { material: "brass" }),
    },
    shackle_r: {
      parent: "lock",
      transform: { position: [0.1, 0.36, 0] },
      mesh: mesh({ cylinder: { radius: 0.028, height: 0.2, segments: 14 } }, { material: "brass" }),
    },
    shackle_top: {
      parent: "lock",
      transform: { position: [0, 0.48, 0], rotation: [90, 0, 0] },
      mesh: mesh({ torus: { radius: 0.1, tube: 0.028 } }, { material: "brass" }),
    },
    keyhole: {
      parent: "lock",
      transform: { position: [0, 0.1, 0.075] },
      mesh: mesh({ cylinder: { radius: 0.025, height: 0.014, segments: 12 } }, { material: "keyhole" }),
    },
    keyhole_slot: {
      parent: "lock",
      transform: { position: [0, 0.05, 0.075] },
      mesh: mesh({ box: { size: [0.02, 0.045, 0.012] } }, { material: "keyhole" }),
    },
    key: {
      transform: { position: [0.32, 0.26, 0.18], rotation: [0, 25, 90], scale: [1.3, 1.3, 1.3] },
      mesh: modelMesh(keyMesh, {
        name: "brass_key",
        material: "brass",
        crease: 35,
        quantize: true,
        cast_shadows: true,
      }),
    },
    tongs: {
      transform: { position: [0, 1.12, 0.32], rotation: [-22, 0, 0] },
    },
    tong_l: {
      parent: "tongs",
      transform: { position: [-0.055, 0, 0], rotation: [0, 0, 10] },
      mesh: mesh({ box: { size: [0.035, 0.58, 0.028] } }, { material: "steel" }),
      body: { type: "kinematic", shape: { box: { size: [0.035, 0.58, 0.028] } } },
    },
    tong_r: {
      parent: "tongs",
      transform: { position: [0.055, 0, 0], rotation: [0, 0, -10] },
      mesh: mesh({ box: { size: [0.035, 0.58, 0.028] } }, { material: "steel" }),
      body: { type: "kinematic", shape: { box: { size: [0.035, 0.58, 0.028] } } },
    },
    tong_tip_l: {
      parent: "tong_l",
      transform: { position: [0.01, -0.34, 0], rotation: [0, 0, -12] },
      mesh: mesh({ box: { size: [0.05, 0.1, 0.04] } }, { material: "steel" }),
    },
    tong_tip_r: {
      parent: "tong_r",
      transform: { position: [-0.01, -0.34, 0], rotation: [0, 0, 12] },
      mesh: mesh({ box: { size: [0.05, 0.1, 0.04] } }, { material: "steel" }),
    },
    tong_hinge: {
      parent: "tongs",
      transform: { position: [0, 0.28, 0], rotation: [90, 0, 0] },
      mesh: mesh({ cylinder: { radius: 0.03, height: 0.08, segments: 12 } }, { material: "steel" }),
    },
    // Soft brass sheet that drapes once the melt starts.
    melt_sheet: {
      transform: { position: [0, 0.58, 0], rotation: [-90, 0, 0] },
      cloth: {
        size: [0.4, 0.52],
        segments: [16, 18],
        preset: "silk",
        stretch: 0.0018,
        bend: 0.06,
        mass: 0.4,
        damping: 0.38,
        thickness: 0.022,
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
    camera: { position: [1.75, 1.2, 2.95], target: [0, 0.5, 0], fov: 34 },
    lighting: st.lighting,
    environment: st.environment,
    post: { ...st.post, bloom: pass === "pbr" ? 0.26 : 0.04, exposure: 1.02 },
    physics: { gravity: [0, -9.81, 0], ground: 0 },
    materials,
    nodes,
    timeline: {
      duration: 5.5,
      loop: "once",
      tracks: {
        tongs_down: track("tongs", "position", [
          key(0, [0, 1.12, 0.32]),
          key(lift, [0, 0.7, 0.04], "ease_in_out_cubic"),
          key(melt, [0, 0.66, 0], "ease_in_out_sine"),
          key(melt + 1.2, [0, 1.32, 0], "ease_in_out_cubic"),
          key(5.5, [0, 1.42, 0.04]),
        ]),
        tongs_rot: track("tongs", "rotation", [
          key(0, [-22, 0, 0]),
          key(lift, [-4, 0, 0], "ease_in_out_cubic"),
          key(melt + 1.2, [10, 0, 0], "ease_in_out_cubic"),
          key(5.5, [6, 0, 0]),
        ]),
        grip_l: track("tong_l", "rotation", [
          key(0, [0, 0, 18]),
          key(lift - 0.15, [0, 0, 18]),
          key(lift, [0, 0, 3], "ease_in_out_cubic"),
          key(5.5, [0, 0, 3]),
        ]),
        grip_r: track("tong_r", "rotation", [
          key(0, [0, 0, -18]),
          key(lift - 0.15, [0, 0, -18]),
          key(lift, [0, 0, -3], "ease_in_out_cubic"),
          key(5.5, [0, 0, -3]),
        ]),
        hide_lock: track("lock", "opacity", [
          key(0, 1),
          key(melt - 0.05, 1),
          key(melt + 0.08, 0),
        ]),
        hide_key: track("key", "opacity", [
          key(0, 1),
          key(melt - 0.05, 1),
          key(melt + 0.08, 0),
        ]),
        lock_lift: track("lock", "position", [
          key(0, [0, 0.3, 0]),
          key(lift, [0, 0.3, 0]),
          key(melt, [0, 0.44, 0], "ease_in_out_sine"),
        ]),
        // Soft droop of the solid lock before the cloth takes over.
        lock_droop: track("lock", "scale", [
          key(0, [1, 1, 1]),
          key(melt - 0.15, [1, 1, 1]),
          key(melt, [1.08, 0.72, 1.05], "ease_in_cubic"),
          key(melt + 0.08, [1.2, 0.45, 1.1]),
        ]),
        key_lift: track("key", "position", [
          key(0, [0.26, 0.24, 0.16]),
          key(lift, [0.26, 0.24, 0.16]),
          key(melt, [0.26, 0.38, 0.16], "ease_in_out_sine"),
        ]),
        key_droop: track("key", "scale", [
          key(0, [1, 1, 1]),
          key(melt - 0.1, [1, 1, 1]),
          key(melt + 0.05, [1.15, 0.55, 1.05], "ease_in_cubic"),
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
  const backdrop =
    pass === "wireframe"
      ? { linear_gradient: { from: "#0b1017", to: "#151f2b", angle: 180 } }
      : pass === "clay"
        ? { solid: "#9aa0a8" }
        : { solid: "#e4dfd6" };
  ops.push({ op: "add", path: "/environment/background", value: backdrop });
  ops.push({
    op: "add",
    path: "/materials/studio_backdrop",
    value: {
      ...materialFor("studio_backdrop", pass),
      color: pass === "pbr" ? "#e4dfd6" : materialFor("studio_backdrop", pass).color,
    },
  });
  ops.push({
    op: "add",
    path: "/post/bloom",
    value: pass === "pbr" ? 0.18 : 0.04,
  });
  ops.push({
    op: "add",
    path: "/post/exposure",
    value: pass === "clay" ? 0.9 : 1.0,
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
