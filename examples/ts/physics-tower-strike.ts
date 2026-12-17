/**
 * Medieval stone keep struck by a falling highland granite boulder.
 *
 * - A ~14.5 m Norman stone keep built from ~400 individual dynamic running-bond
 *   `box` blocks (interlocking corner quoins, recessed arrow slits, wrap-around
 *   stepped corner buttresses, balanced corbel stringcourse, and crenellated
 *   merlon battlements) stands settled at rest atop a mossy rocky highland hill.
 * - The sculpted hilltop mound and surrounding rolling moorland use
 *   `collider: "mesh"`, studded with fractured granite bedrock outcrops.
 * - A craggy highland granite boulder (`collider: "convex"`) enters from above
 *   off-frame after the hero opening shot and strikes the upper keep, shattering
 *   it into individual tumbling stone blocks that cascade down the slope and
 *   settle around the ruined lower keep walls.
 *
 * Textures generated with Nano Banana 3 (see
 * `apps/docs/public/showcase/physics-tower-strike/LICENSE.md`).
 *
 * Usage:
 *   node examples/ts/physics-tower-strike.ts > tower-strike.json
 *   node examples/ts/physics-tower-strike.ts --local > tower-strike.json
 *   motion-sdk render tower-strike.json --export film
 */
import { resolve } from "node:path";
import { defineScene, key, track, type Color, type Material, type Node, type Scene, type Texture, type Vec3 } from "@motion-sdk/scene";
import { glbDataUri, poly, quadSphere, toGlb, toMesh, type Mesh, type Poly, type V3 } from "@motion-sdk/scene/model";

export const ASSETS = "/showcase/physics-tower-strike";

const DURATION = 11.0;
const TERRAIN_SIZE = 280;
const TERRAIN_SCALE = 58;
const TERRAIN_BASE_Y = -1.8;
const HILL_TOP_Y = 3.2; // 5.0 m rise above surrounding moorland floor (-1.8 m)
const PLINTH_TOP_Y = 4.1;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);
  const nx00 = n000 + (n100 - n000) * u;
  const nx10 = n010 + (n110 - n010) * u;
  const nx01 = n001 + (n101 - n001) * u;
  const nx11 = n011 + (n111 - n011) * u;
  const nxy0 = nx00 + (nx10 - nx00) * v;
  const nxy1 = nx01 + (nx11 - nx01) * v;
  return nxy0 + (nxy1 - nxy0) * w;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Builds an angular multi-faceted granite rock mesh (planar cleavage cuts plus
 * multi-octave ridged displacement and world-scaled box UVs) serialized as an
 * inline quantized GLB data URI for `model` geometry (`collider: "convex"` or
 * `collider: "mesh"`).
 */
function buildGraniteRockGlb(opts: {
  name: string;
  radius: number;
  subdiv: number;
  stretch: Vec3;
  uvScale: number;
  seed: number;
  cleavagePlanes: number;
  jaggedness?: number;
}): string {
  const rand = mulberry32(opts.seed);
  const jag = opts.jaggedness ?? 0.22;
  const planes: { n: V3; d: number }[] = [];
  for (let i = 0; i < opts.cleavagePlanes; i++) {
    const theta = rand() * Math.PI * 2;
    const z = rand() * 2 - 1;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    planes.push({
      n: [r * Math.cos(theta), z, r * Math.sin(theta)],
      d: opts.radius * (0.68 + rand() * 0.26),
    });
  }

  const base: Poly = quadSphere(opts.radius, opts.subdiv);
  const verts: V3[] = base.verts.map(([vx, vy, vz]) => {
    const len = Math.hypot(vx, vy, vz) || 1;
    const nx = vx / len;
    const ny = vy / len;
    const nz = vz / len;

    const f1 = valueNoise3(nx * 2.2 + 5, ny * 2.2 + 3, nz * 2.2 + 7, opts.seed);
    const f2 = valueNoise3(nx * 5.0 + 11, ny * 5.0 + 13, nz * 5.0 + 17, opts.seed + 31);
    const ridge = 1 - Math.abs(f1 * 2 - 1);
    const disp = 0.84 + jag * ridge + 0.10 * (f2 - 0.5);
    let px = vx * disp;
    let py = vy * disp;
    let pz = vz * disp;

    for (const pl of planes) {
      const proj = px * pl.n[0] + py * pl.n[1] + pz * pl.n[2];
      if (proj > pl.d) {
        const cut = (proj - pl.d) * 0.86;
        px -= pl.n[0] * cut;
        py -= pl.n[1] * cut;
        pz -= pl.n[2] * cut;
      }
    }

    return [px * opts.stretch[0], py * opts.stretch[1], pz * opts.stretch[2]];
  });

  const rockMesh = toMesh(poly(verts, base.faces), { crease: 28, uv: "box" });
  const scaledUvs = new Float32Array(rockMesh.uvs.length);
  for (let i = 0; i < rockMesh.uvs.length; i++) {
    scaledUvs[i] = rockMesh.uvs[i] * opts.uvScale;
  }
  const finalMesh: Mesh = {
    positions: rockMesh.positions,
    normals: rockMesh.normals,
    uvs: scaledUvs,
    indices: rockMesh.indices,
  };
  return glbDataUri(toGlb([{ name: opts.name, mesh: finalMesh }], { quantize: true }));
}

/**
 * Evaluates the sculpted hilltop knoll elevation at `(x, z)` rising 5.0 m
 * from the surrounding moorland base (`TERRAIN_BASE_Y = -1.8 m`) up to the
 * flat keep crown (`HILL_TOP_Y = 3.2 m`).
 */
function hillKnollHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const rise = HILL_TOP_Y - TERRAIN_BASE_Y;
  const crown = 1 - smoothstep(6.6, 26.5, r);
  const slopeBand = smoothstep(6.4, 11.2, r) * (1 - smoothstep(20.0, 26.5, r));
  const undulation =
    (valueNoise3(x * 0.09 + 3.1, 0.4, z * 0.09 + 7.4, 411) - 0.5) * 1.35 +
    (valueNoise3(x * 0.20 + 11.7, 0.8, z * 0.20 + 2.9, 719) - 0.5) * 0.40;
  return TERRAIN_BASE_Y + Math.max(0, crown * rise + slopeBand * undulation);
}

/**
 * Builds the smooth hilltop mound mesh with world-space UVs matching
 * `Geometry::Terrain` (`scale = TERRAIN_SCALE`) so the skirt merges seamlessly
 * into the lower rolling moorland.
 */
function buildHillKnollGlb(): string {
  const span = 58;
  const seg = 38;
  const stride = seg + 1;
  const vCount = stride * stride;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);

  const half = span / 2;
  const eps = 0.35;
  for (let r = 0; r <= seg; r++) {
    const z = -half + (r / seg) * span;
    for (let c = 0; c <= seg; c++) {
      const x = -half + (c / seg) * span;
      const idx = r * stride + c;
      const edgeDrop = smoothstep(25.5, 29.0, Math.hypot(x, z)) * 0.14;
      const y = hillKnollHeight(x, z) - edgeDrop;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      const hx = hillKnollHeight(x + eps, z) - hillKnollHeight(x - eps, z);
      const hz = hillKnollHeight(x, z + eps) - hillKnollHeight(x, z - eps);
      const nx = -hx;
      const ny = 2 * eps;
      const nz = -hz;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      normals[idx * 3] = nx / nLen;
      normals[idx * 3 + 1] = ny / nLen;
      normals[idx * 3 + 2] = nz / nLen;

      uvs[idx * 2] = (x + TERRAIN_SIZE * 0.5) / TERRAIN_SCALE;
      uvs[idx * 2 + 1] = (z + TERRAIN_SIZE * 0.5) / TERRAIN_SCALE;
    }
  }

  const indices = new Uint32Array(seg * seg * 6);
  let ptr = 0;
  for (let r = 0; r < seg; r++) {
    for (let c = 0; c < seg; c++) {
      const a = r * stride + c;
      const b = a + stride;
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = a + 1;
      indices[ptr++] = a + 1;
      indices[ptr++] = b;
      indices[ptr++] = b + 1;
    }
  }

  const mesh: Mesh = { positions, normals, uvs, indices };
  return glbDataUri(toGlb([{ name: "hill_knoll", mesh }], { quantize: true }));
}

interface AshlarVariant {
  id: string;
  color: Color;
  offset: [number, number];
  repeat: [number, number];
  rotation: number;
  roughness: number;
  normalScale: number;
}

// 15 single-stone dressed limestone material variants (all backed by seamless `ashlar_stone`
// with distinct natural mineral tints, UV offsets, scales, and rotations so no miniature brick
// grid ever repeats inside an individual 3D stone block).
const ASHLAR_VARIANTS: AshlarVariant[] = [
  // 0..2: Damp mossy lower-course weathered grey-olive limestone (horizontal bedding: 0/180 deg only)
  { id: "ashlar_0", color: "#8e8878", offset: [0.05, 0.11], repeat: [0.92, 0.62], rotation: 0, roughness: 0.97, normalScale: 1.60 },
  { id: "ashlar_1", color: "#9a9382", offset: [0.47, 0.33], repeat: [0.86, 0.58], rotation: 180, roughness: 0.96, normalScale: 1.56 },
  { id: "ashlar_2", color: "#827e70", offset: [0.71, 0.64], repeat: [0.96, 0.64], rotation: 0, roughness: 0.97, normalScale: 1.62 },
  // 3..11: Warm weathered medieval limestone / buff / silver-grey shaft blocks
  { id: "ashlar_3", color: "#c9bea8", offset: [0.12, 0.08], repeat: [0.85, 0.56], rotation: 0, roughness: 0.92, normalScale: 1.46 },
  { id: "ashlar_4", color: "#bdb39e", offset: [0.36, 0.24], repeat: [0.95, 0.62], rotation: 180, roughness: 0.93, normalScale: 1.48 },
  { id: "ashlar_5", color: "#b1a896", offset: [0.62, 0.45], repeat: [0.78, 0.52], rotation: 0, roughness: 0.94, normalScale: 1.44 },
  { id: "ashlar_6", color: "#d1c4ac", offset: [0.19, 0.73], repeat: [0.90, 0.58], rotation: 180, roughness: 0.91, normalScale: 1.48 },
  { id: "ashlar_7", color: "#a6a093", offset: [0.81, 0.14], repeat: [0.82, 0.55], rotation: 0, roughness: 0.95, normalScale: 1.52 },
  { id: "ashlar_8", color: "#c4b8a1", offset: [0.43, 0.62], repeat: [1.02, 0.66], rotation: 180, roughness: 0.92, normalScale: 1.42 },
  { id: "ashlar_9", color: "#b7ac97", offset: [0.27, 0.39], repeat: [0.76, 0.50], rotation: 0, roughness: 0.93, normalScale: 1.46 },
  { id: "ashlar_10", color: "#cdc1ab", offset: [0.67, 0.82], repeat: [0.88, 0.60], rotation: 180, roughness: 0.91, normalScale: 1.48 },
  { id: "ashlar_11", color: "#bab4a5", offset: [0.52, 0.09], repeat: [0.92, 0.54], rotation: 0, roughness: 0.93, normalScale: 1.44 },
  // 12..14: Pale sun-bleached upper shaft & battlement limestone
  { id: "ashlar_12", color: "#d7ccb7", offset: [0.14, 0.51], repeat: [0.84, 0.56], rotation: 0, roughness: 0.90, normalScale: 1.42 },
  { id: "ashlar_13", color: "#cfc5b2", offset: [0.59, 0.28], repeat: [0.94, 0.60], rotation: 180, roughness: 0.91, normalScale: 1.44 },
  { id: "ashlar_14", color: "#ddd3bf", offset: [0.31, 0.77], repeat: [0.80, 0.54], rotation: 0, roughness: 0.89, normalScale: 1.40 },
];

/**
 * Picks a deterministic ashlar variant per stone block with realistic vertical
 * weathering: damp mossy limestone along the base, varied buff/grey ashlar up
 * the shaft, and sun-bleached pale stone on the battlements.
 */
function pickAshlarMaterial(course: number, totalCourses: number, rand: () => number): string {
  const hFrac = course / Math.max(1, totalCourses - 1);
  const r = rand();
  if (hFrac < 0.16) {
    if (r < 0.62) return ASHLAR_VARIANTS[Math.floor(rand() * 3)]!.id;
    return ASHLAR_VARIANTS[3 + Math.floor(rand() * 6)]!.id;
  }
  if (hFrac < 0.30 && r < 0.24) {
    return ASHLAR_VARIANTS[Math.floor(rand() * 3)]!.id;
  }
  if (hFrac > 0.78) {
    if (r < 0.55) return ASHLAR_VARIANTS[12 + Math.floor(rand() * 3)]!.id;
    return ASHLAR_VARIANTS[3 + Math.floor(rand() * 9)]!.id;
  }
  return ASHLAR_VARIANTS[3 + Math.floor(rand() * 10)]!.id;
}

interface Segment1D {
  center: number;
  length: number;
}

function buildWallSegments(halfSpan: number, count: number, jointGap: number, slitWidth: number): Segment1D[] {
  const fullSpan = halfSpan * 2;
  if (slitWidth > 0) {
    const sideSpan = halfSpan - slitWidth * 0.5;
    const perSide = Math.max(1, Math.floor(count / 2));
    const segLen = (sideSpan - jointGap * (perSide - 1)) / perSide;
    const out: Segment1D[] = [];
    for (let i = 0; i < perSide; i++) {
      const xL = -halfSpan + i * (segLen + jointGap) + segLen * 0.5;
      out.push({ center: xL, length: segLen });
    }
    for (let i = 0; i < perSide; i++) {
      const xR = slitWidth * 0.5 + i * (segLen + jointGap) + segLen * 0.5;
      out.push({ center: xR, length: segLen });
    }
    return out;
  }
  const segLen = (fullSpan - jointGap * (count - 1)) / count;
  const out: Segment1D[] = [];
  for (let i = 0; i < count; i++) {
    const c = -halfSpan + i * (segLen + jointGap) + segLen * 0.5;
    out.push({ center: c, length: segLen });
  }
  return out;
}

export function buildScene(assetsBase: string = ASSETS): Scene {
  const rand = mulberry32(13847);

  // Textures: Nano Banana 3 PBR packs (albedo + normal + ORM) + 360 golden-hour sky panorama.
  const textures: Record<string, Texture> = {
    sky_pano: { src: `${assetsBase}/sky_golden_pano.jpg`, size: 2048 },
    hillside_albedo: { src: `${assetsBase}/hillside_ground_albedo.webp`, size: 1024 },
    hillside_normal: { src: `${assetsBase}/hillside_ground_normal.webp`, size: 1024 },
    hillside_orm: { src: `${assetsBase}/hillside_ground_orm.webp`, size: 1024 },
    boulder_albedo: { src: `${assetsBase}/boulder_granite_albedo.webp`, size: 1024 },
    boulder_normal: { src: `${assetsBase}/boulder_granite_normal.webp`, size: 1024 },
    boulder_orm: { src: `${assetsBase}/boulder_granite_orm.webp`, size: 1024 },
    ashlar_stone_albedo: { src: `${assetsBase}/ashlar_stone_albedo.webp`, size: 1024 },
    ashlar_stone_normal: { src: `${assetsBase}/ashlar_stone_normal.webp`, size: 1024 },
    ashlar_stone_orm: { src: `${assetsBase}/ashlar_stone_orm.webp`, size: 1024 },
    ashlar_aged_albedo: { src: `${assetsBase}/ashlar_aged_albedo.webp`, size: 1024 },
    ashlar_aged_normal: { src: `${assetsBase}/ashlar_aged_normal.webp`, size: 1024 },
    ashlar_aged_orm: { src: `${assetsBase}/ashlar_aged_orm.webp`, size: 1024 },
  };

  // GPU texture-slot budget: renderer allows 64 slots without deduplication.
  // 1 (sky) + 4 (hillside) + 3 (bedrock) + 4 (boulder) + 3 (plinth) + 15 * 3 (ashlar) = 60 slots.
  const materials: Record<string, Material> = {
    sky_pano: {
      color: "#ffffff",
      map: { texture: "sky_pano" },
      unlit: true,
      double_sided: true,
      // Routed to transparent pass so the far sky sphere stays out of the f16 G-buffer
      // and never develops GTAO depth-quantization rings across the clouds.
      opacity: 0.999,
    },
    hillside_ground: {
      color: "#7e8b60",
      map: { texture: "hillside_albedo", repeat: [16, 16] },
      normal_map: { texture: "hillside_normal", repeat: [16, 16] },
      metallic_roughness_map: { texture: "hillside_orm", repeat: [16, 16] },
      occlusion_map: { texture: "hillside_orm", repeat: [16, 16] },
      normal_scale: 1.55,
      roughness: 0.97,
      metalness: 0,
    },
    bedrock_rock: {
      color: "#9e9b92",
      map: { texture: "boulder_albedo" },
      normal_map: { texture: "boulder_normal" },
      metallic_roughness_map: { texture: "boulder_orm" },
      normal_scale: 1.7,
      roughness: 0.96,
      metalness: 0,
    },
    boulder_granite: {
      color: "#bdb7aa",
      map: { texture: "boulder_albedo" },
      normal_map: { texture: "boulder_normal" },
      metallic_roughness_map: { texture: "boulder_orm" },
      occlusion_map: { texture: "boulder_orm" },
      normal_scale: 1.9,
      roughness: 0.94,
      metalness: 0,
    },
    plinth_aged: {
      color: "#8e887a",
      map: { texture: "ashlar_aged_albedo", repeat: [3.2, 0.45] },
      normal_map: { texture: "ashlar_aged_normal", repeat: [3.2, 0.45] },
      metallic_roughness_map: { texture: "ashlar_aged_orm", repeat: [3.2, 0.45] },
      normal_scale: 1.65,
      roughness: 0.97,
      metalness: 0,
    },
    interior_dark: {
      color: "#151310",
      roughness: 0.98,
      metalness: 0,
    },
  };

  for (const v of ASHLAR_VARIANTS) {
    const tex = { repeat: v.repeat, offset: v.offset, rotation: v.rotation };
    materials[v.id] = {
      color: v.color,
      map: { texture: "ashlar_stone_albedo", ...tex },
      normal_map: { texture: "ashlar_stone_normal", ...tex },
      metallic_roughness_map: { texture: "ashlar_stone_orm", ...tex },
      normal_scale: v.normalScale,
      roughness: v.roughness,
      metalness: 0,
    };
  }

  const nodes: Record<string, Node> = {};

  // 1. Golden-hour 360 highland sky panorama sphere rotated to align its warm sun glow with our key light.
  nodes.sky_dome = {
    transform: {
      position: [0, -20, 0],
      rotation: [0, 70, 0],
      scale: [-230, 230, 230],
    },
    mesh: {
      geometry: { sphere: { radius: 1 } },
      material: "sky_pano",
      cast_shadows: false,
      receive_shadows: false,
    },
  };

  // 2. Surrounding low rolling highland moorland (`collider: "mesh"`) + elevated hilltop mound (`collider: "mesh"`).
  nodes.hillside_terrain = {
    transform: { position: [0, TERRAIN_BASE_Y, 0] },
    mesh: {
      geometry: {
        terrain: {
          size: [TERRAIN_SIZE, TERRAIN_SIZE],
          resolution: 96,
          height: 10.5,
          scale: TERRAIN_SCALE,
          octaves: 5,
          flat: { center: [0, 0], radius: 26, falloff: 36 },
          seed: 37,
        },
      },
      material: "hillside_ground",
      cast_shadows: false,
      receive_shadows: true,
    },
    body: {
      type: "static",
      collider: "mesh",
      friction: 0.82,
      bounce: 0.05,
    },
  };

  nodes.hill_knoll = {
    mesh: {
      geometry: { model: { src: buildHillKnollGlb() } },
      material: "hillside_ground",
      cast_shadows: false,
      receive_shadows: true,
    },
    body: {
      type: "static",
      collider: "mesh",
      friction: 0.82,
      bounce: 0.05,
    },
  };

  // 3. Fractured highland granite bedrock outcrops embedded around the grassy hillside slopes.
  const outcrops: { id: string; x: number; z: number; radius: number; stretch: Vec3; rotY: number; sink: number; seed: number }[] = [
    { id: "outcrop_se", x: 10.8, z: 7.6, radius: 1.95, stretch: [1.40, 0.58, 1.06], rotY: 28, sink: 0.50, seed: 501 },
    { id: "outcrop_sw", x: -9.6, z: 9.8, radius: 1.65, stretch: [1.26, 0.55, 1.12], rotY: -41, sink: 0.46, seed: 502 },
    { id: "outcrop_ne", x: 13.0, z: -4.8, radius: 2.30, stretch: [1.44, 0.64, 0.98], rotY: 74, sink: 0.54, seed: 503 },
    { id: "outcrop_w", x: -12.4, z: -3.2, radius: 1.85, stretch: [1.30, 0.60, 1.14], rotY: 116, sink: 0.48, seed: 504 },
    { id: "outcrop_fg", x: 5.6, z: 14.8, radius: 1.50, stretch: [1.50, 0.50, 0.96], rotY: -18, sink: 0.40, seed: 505 },
    { id: "outcrop_far_w", x: -19.5, z: 4.5, radius: 2.10, stretch: [1.55, 0.54, 1.10], rotY: 52, sink: 0.52, seed: 506 },
    { id: "outcrop_far_nw", x: -16.8, z: -14.2, radius: 2.40, stretch: [1.38, 0.62, 1.18], rotY: -68, sink: 0.54, seed: 507 },
    { id: "outcrop_far_e", x: 18.8, z: -12.5, radius: 2.15, stretch: [1.46, 0.58, 1.04], rotY: 142, sink: 0.52, seed: 508 },
    { id: "outcrop_far_se", x: 16.5, z: 14.2, radius: 1.75, stretch: [1.42, 0.52, 1.08], rotY: -105, sink: 0.48, seed: 509 },
  ];
  for (const o of outcrops) {
    const gy = hillKnollHeight(o.x, o.z);
    nodes[o.id] = {
      transform: {
        position: [o.x, gy + o.radius * o.stretch[1] * (1 - o.sink) - 0.18, o.z],
        rotation: [0, o.rotY, 0],
      },
      mesh: {
        geometry: {
          model: {
            src: buildGraniteRockGlb({
              name: o.id,
              radius: o.radius,
              subdiv: 3,
              stretch: o.stretch,
              uvScale: 0.48,
              seed: o.seed,
              cleavagePlanes: 8,
              jaggedness: 0.24,
            }),
          },
        },
        material: "bedrock_rock",
        cast_shadows: true,
        receive_shadows: true,
      },
      body: {
        type: "static",
        collider: "mesh",
        friction: 0.82,
        bounce: 0.06,
      },
    };
  }

  // 4. Weathered mossy static foundation plinth seated deeply into the hilltop plateau.
  nodes.keep_plinth_lower = {
    transform: { position: [0, 3.05, 0] },
    mesh: {
      geometry: { box: { size: [11.2, 1.30, 11.2] } },
      material: "plinth_aged",
      cast_shadows: true,
      receive_shadows: true,
    },
    body: { type: "static", friction: 0.92, bounce: 0.0 },
  };
  nodes.keep_plinth_upper = {
    transform: { position: [0, 3.90, 0] },
    mesh: {
      geometry: { box: { size: [10.0, 0.40, 10.0] } },
      material: "plinth_aged",
      cast_shadows: true,
      receive_shadows: true,
    },
    body: { type: "static", friction: 0.92, bounce: 0.0 },
  };
  nodes.keep_interior_floor = {
    transform: { position: [0, 4.12, 0] },
    mesh: {
      geometry: { box: { size: [5.0, 0.04, 5.0] } },
      material: "interior_dark",
      cast_shadows: false,
      receive_shadows: true,
    },
  };

  // 5. Dynamic medieval Norman keep: ~412 horizontal running-bond stone blocks (~14.5 m tall).
  // 8.2 m square footprint, 1.58 m thick fortress walls, 14 shaft courses (0.82 m) + parapet +
  // crenellated merlons + 7-course wrap-around stepped corner buttresses. Odd block counts (7/5)
  // bridge arrow slits cleanly with true lintels so the tower settles cleanly at rest from t = 0.
  const OUTER = 8.2;
  const WALL_T = 1.58;
  const HALF_OUT = OUTER * 0.5; // 4.10 m
  const HALF_IN = HALF_OUT - WALL_T; // 2.52 m (5.04 m hollow interior)
  const WALL_MID = HALF_OUT - WALL_T * 0.5; // 3.31 m
  const COURSE_H = 0.82;
  const SHAFT_COURSES = 14; // 14 * 0.82 = 11.48 m shaft (y = 4.10 .. 15.58 m)
  const N_FULL = 7;
  const N_IN = 5;
  const JOINT_GAP = 0.010;
  const STONE_DENSITY = 2.4;

  let blockCount = 0;
  const addStoneBlock = (
    id: string,
    pos: Vec3,
    size: Vec3,
    material: string,
    massScale = 1,
  ) => {
    const vol = size[0] * size[1] * size[2];
    nodes[id] = {
      transform: { position: pos },
      mesh: {
        geometry: { box: { size } },
        material,
        cast_shadows: true,
        receive_shadows: true,
      },
      body: {
        type: "dynamic",
        mass: +(Math.max(0.5, vol * STONE_DENSITY * massScale)).toFixed(3),
        friction: 0.92,
        bounce: 0.02,
      },
    };
    blockCount++;
  };

  // 5a. Main hollow running-bond keep shaft with two tiers of arrow-slit embrasures and
  // a subtle balanced corbel stringcourse on course 13 beneath the battlements.
  const isArrowSlitCourse = (c: number) => (c >= 4 && c <= 5) || (c >= 9 && c <= 10);

  for (let c = 0; c < SHAFT_COURSES; c++) {
    const y = PLINTH_TOP_Y + (c + 0.5) * COURSE_H;
    const slitW = isArrowSlitCourse(c) ? 0.38 : 0;
    const nsFull = c % 2 === 0;
    const massScale = 1.0 + 0.7 * (1.0 - c / Math.max(1, SHAFT_COURSES - 1));
    const wallHere = c === SHAFT_COURSES - 1 ? WALL_T + 0.14 : WALL_T;
    const halfOutHere = WALL_MID + wallHere * 0.5;
    const halfInHere = WALL_MID - wallHere * 0.5;

    const nsHalf = nsFull ? halfOutHere : halfInHere - JOINT_GAP;
    const nsCount = nsFull ? N_FULL : N_IN;
    const nsSegs = buildWallSegments(nsHalf, nsCount, JOINT_GAP, slitW);
    for (const [side, zSign] of [
      ["s", 1],
      ["n", -1],
    ] as const) {
      nsSegs.forEach((seg, idx) => {
        const mat = pickAshlarMaterial(c, SHAFT_COURSES + 2, rand);
        addStoneBlock(
          `b_c${c}_${side}_${idx}`,
          [seg.center, y, zSign * WALL_MID],
          [seg.length, COURSE_H, wallHere],
          mat,
          massScale,
        );
      });
    }

    const ewHalf = nsFull ? halfInHere - JOINT_GAP : halfOutHere;
    const ewCount = nsFull ? N_IN : N_FULL;
    const ewSegs = buildWallSegments(ewHalf, ewCount, JOINT_GAP, slitW);
    for (const [side, xSign] of [
      ["e", 1],
      ["w", -1],
    ] as const) {
      ewSegs.forEach((seg, idx) => {
        const mat = pickAshlarMaterial(c, SHAFT_COURSES + 2, rand);
        addStoneBlock(
          `b_c${c}_${side}_${idx}`,
          [xSign * WALL_MID, y, seg.center],
          [wallHere, COURSE_H, seg.length],
          mat,
          massScale,
        );
      });
    }
  }

  // 5b. Stepped wrap-around Norman corner buttress piers (lower 7 courses, interlocked L-bond).
  const BUTTRESS_COURSES = 7;
  const corners: [string, number, number][] = [
    ["se", 1, 1],
    ["sw", -1, 1],
    ["ne", 1, -1],
    ["nw", -1, -1],
  ];
  for (let c = 0; c < BUTTRESS_COURSES; c++) {
    const y = PLINTH_TOP_Y + (c + 0.5) * COURSE_H;
    const depth = c < 4 ? 0.66 : 0.46;
    const span = c < 4 ? 1.50 : 1.26;
    const buttressGap = 0.022;
    const zFull = c % 2 === 0;
    for (const [cname, sx, sz] of corners) {
      const outerX = HALF_OUT + buttressGap + depth;
      const outerZ = HALF_OUT + buttressGap + depth;
      if (zFull) {
        const zLen = span + depth;
        addStoneBlock(
          `but_c${c}_${cname}_z`,
          [sx * (outerX - zLen * 0.5), y, sz * (HALF_OUT + buttressGap + depth * 0.5)],
          [zLen, COURSE_H, depth],
          pickAshlarMaterial(c, SHAFT_COURSES + 2, rand),
          1.15,
        );
        addStoneBlock(
          `but_c${c}_${cname}_x`,
          [sx * (HALF_OUT + buttressGap + depth * 0.5), y, sz * (HALF_OUT - span * 0.5)],
          [depth, COURSE_H, span - JOINT_GAP],
          pickAshlarMaterial(c, SHAFT_COURSES + 2, rand),
          1.15,
        );
      } else {
        const xLen = span + depth;
        addStoneBlock(
          `but_c${c}_${cname}_x`,
          [sx * (HALF_OUT + buttressGap + depth * 0.5), y, sz * (outerZ - xLen * 0.5)],
          [depth, COURSE_H, xLen],
          pickAshlarMaterial(c, SHAFT_COURSES + 2, rand),
          1.15,
        );
        addStoneBlock(
          `but_c${c}_${cname}_z`,
          [sx * (HALF_OUT - span * 0.5), y, sz * (HALF_OUT + buttressGap + depth * 0.5)],
          [span - JOINT_GAP, COURSE_H, depth],
          pickAshlarMaterial(c, SHAFT_COURSES + 2, rand),
          1.15,
        );
      }
    }
  }

  // 5c. Solid interlocking parapet breastwork (`y = 15.58 .. 16.32 m`).
  const PARAPET_H = 0.74;
  const PARAPET_Y = PLINTH_TOP_Y + SHAFT_COURSES * COURSE_H + PARAPET_H * 0.5;
  const PARAPET_T = WALL_T;
  const PARAPET_MID = WALL_MID;
  const nsPar = SHAFT_COURSES % 2 === 0;

  const parapetNs = buildWallSegments(nsPar ? HALF_OUT : HALF_IN - JOINT_GAP, nsPar ? N_FULL : N_IN, JOINT_GAP, 0);
  for (const [side, zSign] of [
    ["s", 1],
    ["n", -1],
  ] as const) {
    parapetNs.forEach((seg, idx) => {
      addStoneBlock(
        `parapet_${side}_${idx}`,
        [seg.center, PARAPET_Y, zSign * PARAPET_MID],
        [seg.length, PARAPET_H, PARAPET_T],
        pickAshlarMaterial(SHAFT_COURSES, SHAFT_COURSES + 2, rand),
        0.84,
      );
    });
  }
  const parapetEw = buildWallSegments(nsPar ? HALF_IN - JOINT_GAP : HALF_OUT, nsPar ? N_IN : N_FULL, JOINT_GAP, 0);
  for (const [side, xSign] of [
    ["e", 1],
    ["w", -1],
  ] as const) {
    parapetEw.forEach((seg, idx) => {
      addStoneBlock(
        `parapet_${side}_${idx}`,
        [xSign * PARAPET_MID, PARAPET_Y, seg.center],
        [PARAPET_T, PARAPET_H, seg.length],
        pickAshlarMaterial(SHAFT_COURSES, SHAFT_COURSES + 2, rand),
        0.84,
      );
    });
  }

  // 5d. Heavy crenellated merlons (`y = 16.32 .. 17.46 m`, ~14.3 m above hilltop crown).
  const MERLON_H = 1.14;
  const MERLON_BASE_Y = PLINTH_TOP_Y + SHAFT_COURSES * COURSE_H + PARAPET_H;
  const MERLON_Y = MERLON_BASE_Y + MERLON_H * 0.5;
  const MERLON_T = WALL_T * 0.80;
  const MERLON_W = 1.18;

  for (const [cname, sx, sz] of corners) {
    addStoneBlock(
      `merlon_corner_${cname}`,
      [sx * PARAPET_MID, MERLON_Y, sz * PARAPET_MID],
      [MERLON_T, MERLON_H, MERLON_T],
      pickAshlarMaterial(SHAFT_COURSES + 1, SHAFT_COURSES + 2, rand),
      0.75,
    );
  }
  const midOffsets = [-1.24, 1.24];
  for (const [side, zSign] of [
    ["s", 1],
    ["n", -1],
  ] as const) {
    midOffsets.forEach((ox, i) => {
      addStoneBlock(
        `merlon_${side}_${i}`,
        [ox, MERLON_Y, zSign * PARAPET_MID],
        [MERLON_W, MERLON_H, MERLON_T],
        pickAshlarMaterial(SHAFT_COURSES + 1, SHAFT_COURSES + 2, rand),
        0.75,
      );
    });
  }
  for (const [side, xSign] of [
    ["e", 1],
    ["w", -1],
  ] as const) {
    midOffsets.forEach((oz, i) => {
      addStoneBlock(
        `merlon_${side}_${i}`,
        [xSign * PARAPET_MID, MERLON_Y, oz],
        [MERLON_T, MERLON_H, MERLON_W],
        pickAshlarMaterial(SHAFT_COURSES + 1, SHAFT_COURSES + 2, rand),
        0.75,
      );
    });
  }

  // 6. Hero falling jagged highland granite boulder (`collider: "convex"`).
  // Starts high off-frame upper-left so frame 0 is a clean intact-keep hero shot,
  // streaks visibly across the golden-hour sky, and smashes squarely into the
  // sunlit front-left upper wall and battlements at t ~ 1.95 s.
  nodes.boulder = {
    transform: {
      position: [-25.0, 32.0, 12.2],
      rotation: [22, -38, 16],
    },
    mesh: {
      geometry: {
        model: {
          src: buildGraniteRockGlb({
            name: "granite_boulder",
            radius: 2.55,
            subdiv: 3,
            stretch: [1.18, 0.86, 1.04],
            uvScale: 0.36,
            seed: 9073,
            cleavagePlanes: 9,
            jaggedness: 0.28,
          }),
        },
      },
      material: "boulder_granite",
      cast_shadows: true,
      receive_shadows: true,
    },
    body: {
      type: "dynamic",
      collider: "convex",
      mass: 2100,
      friction: 0.88,
      bounce: 0.06,
      start: 0.65,
      velocity: [17.2, -5.9, -7.8],
      spin: [44, -26, -86],
    },
  };

  return defineScene({
    seed: 19,
    meta: {
      title: "Medieval stone tower strike",
      description: `A ~14.3 m medieval stone keep (${blockCount} running-bond dynamic blocks) atop a grassy rocky hillside (collider: mesh), struck by a huge falling granite boulder (collider: convex) at golden hour.`,
    },
    canvas: { width: 1920, height: 1080, fps: 30 },
    environment: {
      background: {
        sky: {
          zenith: "#435c82",
          horizon: "#b59d88",
          ground: "#3c3120",
        },
      },
      fog: {
        color: "#b79e85",
        density: 0.0032,
        start: 44,
        height: -1.4,
        height_falloff: 5.5,
        max_opacity: 0.34,
      },
    },
    physics: {
      gravity: [0, -9.81, 0],
      ground: null,
    },
    textures,
    materials,
    nodes,
    lighting: {
      rig: null,
      shadows: {
        strength: 0.95,
        softness: 0.85,
        distance: 52,
        cascades: 3,
        light_size: 1.3,
      },
      lights: {
        sun: {
          directional: {
            direction: [0.89, -0.26, -0.37],
            color: "#ffbe73",
            intensity: 5.0,
            cast_shadows: true,
          },
        },
        sky_fill: {
          hemisphere: {
            sky: "#5677ad",
            ground: "#3c3526",
            intensity: 0.44,
          },
        },
        rim_bounce: {
          directional: {
            direction: [-0.65, -0.35, 0.65],
            color: "#7f9ec8",
            intensity: 0.14,
            cast_shadows: false,
          },
        },
      },
    },
    camera: {
      position: [20.5, 9.8, 31.2],
      target: [0.0, 10.2, 0.0],
      fov: 39,
      near: 0.3,
      far: 500,
    },
    post: {
      msaa: 4,
      bloom: 0,
      tone_mapping: "aces",
      exposure: 0.92,
      ao: {
        radius: 1.35,
        strength: 1.30,
        power: 1.5,
        contact_shadows: 0.65,
        contact_length: 0.85,
        bias: 0.03,
      },
      grade: {
        contrast: 1.14,
        saturation: 1.05,
        temperature: 0.04,
        lift: [-0.014, -0.012, -0.008],
        gain: [1.03, 1.00, 0.96],
      },
      vignette: 0.22,
      grain: 0.016,
    },
    timeline: {
      duration: DURATION,
      loop: "once",
      tracks: {
        cam_pos: track(
          "$camera",
          "position",
          [
            key(0.0, [20.5, 9.8, 31.2] as Vec3),
            key(1.6, [19.0, 9.5, 29.2] as Vec3),
            key(3.2, [25.2, 11.4, 24.8] as Vec3),
            key(6.6, [30.2, 11.8, 13.6] as Vec3),
            key(DURATION, [29.8, 11.0, 4.2] as Vec3),
          ],
          { curve: "smooth" },
        ),
        cam_target: track(
          "$camera",
          "look_at",
          [
            key(0.0, [0.0, 10.2, 0.0] as Vec3),
            key(1.6, [-0.8, 11.4, 0.5] as Vec3),
            key(3.2, [0.8, 9.0, 0.4] as Vec3),
            key(6.6, [2.4, 6.2, -0.8] as Vec3),
            key(DURATION, [3.8, 5.4, -3.2] as Vec3),
          ],
          { curve: "smooth" },
        ),
      },
    },
    exports: {
      film: {
        preset: "x_16x9",
        format: "mp4",
        fps: 30,
        width: 1920,
        height: 1080,
        seamless_loop: false,
      },
      film_4k: {
        format: "mp4",
        fps: 30,
        width: 3840,
        height: 2160,
      },
      poster: {
        format: "png",
        frame_time: 0.0,
        width: 1920,
        height: 1080,
      },
    },
  });
}

const scene = buildScene(ASSETS);

if (import.meta.main) {
  const local = process.argv.includes("--local");
  const out = local ? buildScene(resolve("apps/docs/public/showcase/physics-tower-strike")) : scene;
  console.log(JSON.stringify(out, null, 2));
}

export default scene;
