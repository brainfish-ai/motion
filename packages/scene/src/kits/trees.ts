import type { Color, Geometry, Instances, Material, Node, Vec2 } from "../generated.ts";
import { modelGeometry, poly, type Poly, type V3 } from "../model/index.ts";

export type TreeKind = "conifer" | "broadleaf";
export type TreeSpecies = "pine" | "spruce" | "birch" | "oak";
/**
 * `cards` = leaf-card crowns (world-taste near/mid). `layered` = solid cone/sphere
 * LODs (far). `simple` = single crown.
 */
export type TreeDetail = "simple" | "layered" | "cards";

export interface TreeLook {
  kind: TreeKind;
  height: [number, number];
  crown: number;
  radius: number;
  leaf: Color;
  leafDry: Color;
  bark: Color;
}

/** Species sizes and colours. Numbers from world-taste (MIT). */
export const TREE_SPECIES: Record<TreeSpecies, TreeLook> = {
  pine: {
    kind: "conifer",
    height: [14, 22],
    crown: 0.72,
    radius: 0.2,
    leaf: "#3a4a26",
    leafDry: "#5d5a2c",
    bark: "#5a4636",
  },
  spruce: {
    kind: "conifer",
    height: [10, 18],
    crown: 0.86,
    radius: 0.24,
    leaf: "#26361f",
    leafDry: "#3a4628",
    bark: "#4a3a2e",
  },
  birch: {
    kind: "broadleaf",
    height: [9, 14],
    crown: 0.6,
    radius: 0.13,
    leaf: "#7f8a3a",
    leafDry: "#b59a48",
    bark: "#cfc8b8",
  },
  oak: {
    kind: "broadleaf",
    height: [10, 15],
    crown: 0.65,
    radius: 0.32,
    leaf: "#4e5e2a",
    leafDry: "#7a7334",
    bark: "#5b4d3f",
  },
};

export interface TreeLod {
  /** Metres from any `centers` point: denser card crowns inside. Default 250. */
  near?: number;
  /** Metres: solid low-poly crowns beyond this. Default 550. */
  solid?: number;
  /** Camera / hero positions used to bucket near/mid/far. */
  centers?: Vec2[];
}

export interface TreeStandOptions {
  terrain: string;
  species: TreeSpecies;
  count?: number;
  maxSlope?: number;
  minY?: number;
  maxY?: number;
  area?: Vec2;
  clump?: number;
  exclude?: { center: Vec2; radius: number }[];
  seed?: number;
  wind?: boolean;
  detail?: TreeDetail;
  /** Bake near / mid / far draws (world-taste TREES.near / solid). */
  lod?: TreeLod;
}

function mean(a: [number, number]): number {
  return (a[0] + a[1]) * 0.5;
}

function mul(v: V3, s: number): V3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function add(a: V3, b: V3): V3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function norm(v: V3): V3 {
  const L = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / L, v[1] / L, v[2] / L];
}

function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Deterministic 0..1 from integer seed (world-taste Rng-style). */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** One leaf card centred at `p`, facing roughly `out`. */
function card(p: Poly, pos: V3, out: V3, size: number, next: () => number, droop = 0) {
  const n = norm(add(out, [(next() - 0.5) * 0.8, (next() - 0.2) * 0.8, (next() - 0.5) * 0.8]));
  const a: V3 = Math.abs(n[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  const right = norm(cross(a, n));
  const up0 = norm(cross(n, right));
  const spin = next() * Math.PI * 2;
  const c = Math.cos(spin);
  const s = Math.sin(spin);
  const r = mul(add(mul(right, c), mul(up0, s)), size / 2);
  let u = mul(add(mul(up0, c), mul(right, -s)), size / 2);
  u = [u[0], u[1] - droop * size * 0.3, u[2]];
  const base = p.verts.length;
  p.verts.push(add(add(pos, mul(r, -1)), mul(u, -1)), add(add(pos, r), mul(u, -1)), add(add(pos, r), u), add(add(pos, mul(r, -1)), u));
  // Per-card 0..1 UVs so custom_shader can soft-clip like world-taste leafTexture.
  if (!p.uv) p.uv = [];
  while (p.uv.length < base) p.uv.push([0, 0]);
  p.uv.push([0, 0], [1, 0], [1, 1], [0, 1]);
  p.faces.push([base, base + 1, base + 2, base + 3]);
}

/**
 * Leaf-card crown of height 1 (scaled by instances). `sparse` 1 = near model;
 * below 1 = fewer, bigger cards (world-taste mid LOD).
 */
export function leafCrownMesh(look: TreeLook, seed: number, sparse = 1): Poly {
  const next = rng(seed);
  // Cap mid-LOD enlarge so sparse crowns don't become sky-streaking shards.
  const enlarge = Math.min(1.15, 1 / Math.sqrt(Math.max(sparse, 0.25)));
  const H = 1;
  const crownBase = H * (1 - look.crown);
  const cards = poly();
  if (look.kind === "conifer") {
    const tiers = 14;
    for (let t = 0; t < tiers; t++) {
      const f = t / (tiers - 1);
      const y = crownBase + f * (H - crownBase) * 0.96;
      const reach = (1 - f) ** 0.9 * 0.2 + 0.02;
      const nCards = Math.max(2, Math.round((5 + (1 - f) * 7) * sparse));
      for (let k = 0; k < nCards; k++) {
        const a = (k / nCards) * Math.PI * 2 + next() * 0.6 + t;
        const out: V3 = [Math.cos(a), -0.15, Math.sin(a)];
        const r = reach * (0.45 + next() * 0.6);
        const p: V3 = [Math.cos(a) * r, y - r * 0.25, Math.sin(a) * r];
        // Slightly smaller cards + soft UV cut = softer silhouettes than needles.
        card(cards, p, out, (reach * 1.05 + 0.04) * enlarge, next, 0.55);
      }
    }
  } else {
    const balls: [V3, number][] = [];
    const limbs = 4 + Math.floor(next() * 3);
    for (let l = 0; l < limbs; l++) {
      const f = 0.25 + (l / limbs) * 0.6;
      const y0 = crownBase + f * (H - crownBase) * 0.7;
      const a = next() * Math.PI * 2;
      const len = 0.12 + next() * 0.12;
      balls.push([[Math.cos(a) * len, y0 + len * 0.9, Math.sin(a) * len], 0.1 + next() * 0.06]);
    }
    balls.push([[0, H * 0.9, 0], 0.14]);
    const crownC: V3 = [0, crownBase + (H - crownBase) * 0.55, 0];
    for (const [c, r] of balls) {
      const count = Math.max(3, Math.round(r * 260 * sparse));
      for (let k = 0; k < count; k++) {
        const d = norm([next() * 2 - 1, next() * 2 - 1, next() * 2 - 1]);
        const p = add(c, mul(d, r * Math.cbrt(next())));
        const out = norm([p[0] - crownC[0], p[1] - crownC[1], p[2] - crownC[2]]);
        card(cards, p, out, (0.1 + next() * 0.05) * enlarge, next);
      }
    }
  }
  // Lift so root of crown sits near y=0 when placed with trunk height sink.
  return { ...cards, verts: cards.verts.map((v) => [v[0], v[1], v[2]] as V3) };
}

function scatter(o: TreeStandOptions, extra: { sink?: number; count?: number; area?: Vec2; exclude?: TreeStandOptions["exclude"]; seed?: number } = {}): Instances {
  return {
    on_terrain: {
      terrain: o.terrain,
      count: extra.count ?? o.count ?? 40,
      scale: [0.85, 1.15],
      tilt: 0,
      align: false,
      max_slope: o.maxSlope ?? 38,
      clump: o.clump ?? 0.7,
      sink: extra.sink ?? 0,
      ...(o.minY !== undefined ? { min_y: o.minY } : {}),
      ...(o.maxY !== undefined ? { max_y: o.maxY } : {}),
      ...(extra.area ?? o.area ? { area: extra.area ?? o.area } : {}),
      ...((extra.exclude ?? o.exclude)?.length ? { exclude: extra.exclude ?? o.exclude } : {}),
      ...((extra.seed ?? o.seed) !== undefined ? { seed: extra.seed ?? o.seed } : {}),
    },
  };
}

/** Solid cone/sphere crowns (far LOD) — no UV soft-clip. */
function leafMatSolid(color: Color): Material {
  return { color, roughness: 0.82, shading: "flat", double_sided: true, transmission: 0.72 };
}

/** Leaf-card crowns: soft UV alpha + tip lift (world-taste leafTexture stand-in). */
function leafMatCards(color: Color): Material {
  return {
    color,
    roughness: 0.82,
    shading: "flat",
    double_sided: true,
    transmission: 0.82,
    // Soft elliptical cut-out (leafTexture coverage). Higher cutoff + tighter
    // ellipse round the silhouette; edge-on cards stay thinner without shards.
    alpha_cutoff: 0.32,
    custom_shader: {
      alpha:
        "opacity=pow(clamp(1.0-length((cs_uv(in.uv)-vec2<f32>(0.5))*vec2<f32>(1.2,1.55))*2.05,0.0,1.0),1.55)",
      color:
        "base=base*mix(vec3<f32>(0.82,0.86,0.68),vec3<f32>(1.14,1.08,0.88),smoothstep(0.08,0.92,cs_uv(in.uv).y))",
      // Tip TX via material.transmission (matte thin path); avoid sg_t on fs_matte.
    },
  };
}

function layeredNodes(
  id: string,
  o: TreeStandOptions,
  look: TreeLook,
  h: number,
  crownH: number,
  leaf: string,
  leafDry: string,
  bark: string,
  seed: number,
  count: number,
  extraExclude?: TreeStandOptions["exclude"],
): Record<string, Node> {
  const nodes: Record<string, Node> = {
    [`${id}_trunk`]: {
      parent: o.terrain,
      mesh: {
        geometry: { cone: { radius: look.radius, height: h * (1 - look.crown * 0.55), segments: 5 } },
        material: bark,
        instances: scatter(
          { ...o, seed },
          { sink: -h * (1 - look.crown * 0.55) * 0.45, count, exclude: extraExclude },
        ),
      },
    },
  };
  if (look.kind === "conifer") {
    const skirts = [
      { r: h * 0.22, hh: crownH * 0.55, sinkFrac: 0.42, mat: leaf, segs: 7 },
      { r: h * 0.16, hh: crownH * 0.48, sinkFrac: 0.58, mat: leafDry, segs: 6 },
      { r: h * 0.1, hh: crownH * 0.42, sinkFrac: 0.72, mat: leaf, segs: 5 },
    ];
    skirts.forEach((s, i) => {
      nodes[`${id}_skirt_${i}`] = {
        parent: o.terrain,
        mesh: {
          geometry: { cone: { radius: s.r, height: s.hh, segments: s.segs } },
          material: s.mat,
          cast_shadows: i === 0,
          // No mesh.wind on crowns: outdoor wind is y² in local metres and
          // turns leaf cards / skirts into sky-streaking shards.
          instances: scatter({ ...o, seed }, { sink: -h * s.sinkFrac, count, exclude: extraExclude }),
        },
      };
    });
  } else {
    const balls = [
      { r: h * 0.2, sinkFrac: 0.58, mat: leaf, segs: 10 },
      { r: h * 0.16, sinkFrac: 0.7, mat: leafDry, segs: 8 },
      { r: h * 0.14, sinkFrac: 0.5, mat: leaf, segs: 8 },
    ];
    balls.forEach((b, i) => {
      nodes[`${id}_canopy_${i}`] = {
        parent: o.terrain,
        mesh: {
          geometry: { sphere: { radius: b.r, segments: b.segs } },
          material: b.mat,
          cast_shadows: i === 0,
          instances: scatter({ ...o, seed }, { sink: -h * b.sinkFrac, count, exclude: extraExclude }),
        },
      };
    });
  }
  return nodes;
}

function cardCrownGeom(look: TreeLook, seed: number, sparse: number): Geometry {
  const mesh = leafCrownMesh(look, seed, sparse);
  // Scale unit crown to species height.
  const h = mean(look.height);
  const scaled: Poly = { ...mesh, verts: mesh.verts.map((v) => [v[0] * h, v[1] * h, v[2] * h] as V3) };
  return modelGeometry(scaled, { name: `crown_${look.kind}_${sparse}`, quantize: true });
}

/**
 * Trunk + crown. With `detail: "cards"` (default when `lod` is set), near and
 * mid draws use leaf-card glTF crowns; far draws use solid layered cones/spheres.
 */
export function treeStand(
  id: string,
  o: TreeStandOptions,
): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const look = TREE_SPECIES[o.species];
  const detail: TreeDetail = o.detail ?? (o.lod ? "cards" : "layered");
  const h = mean(look.height);
  const trunkH = h * (1 - look.crown * 0.55);
  const crownH = h * look.crown;
  const bark = `${id}_bark`;
  const leaf = `${id}_leaf`;
  const leafDry = `${id}_leaf_dry`;
  const seed = o.seed ?? (o.species === "pine" ? 11 : o.species === "spruce" ? 13 : o.species === "birch" ? 17 : 19);
  const cardish = detail === "cards";
  const leafFn = cardish ? leafMatCards : leafMatSolid;
  const materials: Record<string, Material> = {
    [bark]: { preset: "gravel", color: look.bark, roughness: 0.95 },
    [leaf]: leafFn(look.leaf),
    [leafDry]: leafFn(look.leafDry),
  };

  if (detail === "simple") {
    const crownGeom: Geometry =
      look.kind === "conifer"
        ? { cone: { radius: h * 0.18, height: crownH, segments: 8 } }
        : { sphere: { radius: h * 0.22, segments: 12 } };
    return {
      materials,
      nodes: {
        [`${id}_trunk`]: {
          parent: o.terrain,
          mesh: {
            geometry: { cone: { radius: look.radius, height: trunkH, segments: 7 } },
            material: bark,
            instances: scatter({ ...o, seed }, { sink: -trunkH * 0.45 }),
          },
        },
        [`${id}_crown`]: {
          parent: o.terrain,
          mesh: {
            geometry: crownGeom,
            material: leaf,
            cast_shadows: true,
            instances: scatter({ ...o, seed }, { sink: -h * (look.kind === "conifer" ? 0.52 : 0.62) }),
          },
        },
      },
    };
  }

  if (detail !== "cards" || !o.lod) {
    return {
      materials,
      nodes: layeredNodes(id, o, look, h, crownH, leaf, leafDry, bark, seed, o.count ?? 40),
    };
  }

  // LOD buckets: near cards, mid sparse cards, far solid layered.
  // Far solids need opaque leaf mats (no UV soft-clip holes on cones/spheres).
  const leafFar = `${id}_leaf_far`;
  const leafDryFar = `${id}_leaf_dry_far`;
  materials[leafFar] = leafMatSolid(look.leaf);
  materials[leafDryFar] = leafMatSolid(look.leafDry);

  const nearR = o.lod.near ?? 250;
  const solidR = o.lod.solid ?? 550;
  const centers = o.lod.centers ?? [[0, 0]];
  const total = o.count ?? 4000;
  const nearCount = Math.max(40, Math.round(total * 0.08));
  const midCount = Math.max(80, Math.round(total * 0.22));
  const farCount = Math.max(100, total - nearCount - midCount);

  const nearGeom = cardCrownGeom(look, seed, 1);
  const midGeom = cardCrownGeom(look, seed + 3, 0.45);

  // Exclude far/mid from near keep-out circles around cameras (rough ring bake).
  const nearKeep = centers.map((c) => ({ center: c, radius: nearR }));
  const midKeep = centers.map((c) => ({ center: c, radius: solidR }));

  const nodes: Record<string, Node> = {
    [`${id}_trunk_near`]: {
      parent: o.terrain,
      mesh: {
        geometry: { cone: { radius: look.radius, height: trunkH, segments: 7 } },
        material: bark,
        instances: scatter({ ...o, seed }, { sink: -trunkH * 0.45, count: nearCount, area: [nearR * 2.2, nearR * 2.2] }),
      },
    },
    [`${id}_crown_near`]: {
      parent: o.terrain,
      mesh: {
        geometry: nearGeom,
        material: leaf,
        cast_shadows: true,
        instances: scatter({ ...o, seed }, { sink: -h * 0.02, count: nearCount, area: [nearR * 2.2, nearR * 2.2] }),
      },
    },
    [`${id}_trunk_mid`]: {
      parent: o.terrain,
      mesh: {
        geometry: { cone: { radius: look.radius * 0.9, height: trunkH, segments: 5 } },
        material: bark,
        instances: scatter(
          { ...o, seed: seed + 1 },
          {
            sink: -trunkH * 0.45,
            count: midCount,
            area: [solidR * 2.1, solidR * 2.1],
            exclude: [...(o.exclude ?? []), ...nearKeep],
          },
        ),
      },
    },
    [`${id}_crown_mid`]: {
      parent: o.terrain,
      mesh: {
        geometry: midGeom,
        material: leafDry,
        cast_shadows: true,
        instances: scatter(
          { ...o, seed: seed + 1 },
          {
            sink: -h * 0.02,
            count: midCount,
            area: [solidR * 2.1, solidR * 2.1],
            exclude: [...(o.exclude ?? []), ...nearKeep],
          },
        ),
      },
    },
    ...layeredNodes(
      `${id}_far`,
      { ...o, seed: seed + 2 },
      look,
      h,
      crownH,
      leafFar,
      leafDryFar,
      bark,
      seed + 2,
      farCount,
      [...(o.exclude ?? []), ...midKeep],
    ),
  };

  return { nodes, materials };
}

/** Merge several tree stands (convenience for multi-species forests). */
export function mergeStands(
  ...stands: { nodes: Record<string, Node>; materials: Record<string, Material> }[]
): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const nodes: Record<string, Node> = {};
  const materials: Record<string, Material> = {};
  for (const s of stands) {
    Object.assign(nodes, s.nodes);
    Object.assign(materials, s.materials);
  }
  return { nodes, materials };
}
