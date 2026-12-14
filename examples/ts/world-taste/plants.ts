/**
 * Based on world-taste by Prasenjit (@prasenx, https://x.com/prasenx) —
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak).
 */
import { grassNodes, treeStand } from "@motion-sdk/scene/kits";
import type { Instance, Material, Node } from "@motion-sdk/scene";
import { glbDataUri, toGlb, type Mesh } from "@motion-sdk/scene/model";
import { valleyLodCenters } from "./cameras.ts";
import {
  clamp,
  GRASS_PATCH,
  grassAt,
  heightAt,
  lin,
  linToHex,
  Rng,
  slopeAt,
  smoothstep,
  treeAt,
  TREES_CFG,
  treeSpecies,
  worldNoise,
  type ValleySpecies,
} from "./core.ts";
import { MEADOW } from "./land.ts";
import { barkCustomMaterial, leafCardCustomMaterial, leafSolidCustomMaterial } from "./shaders.ts";

// ------------------------------------------------------------------ geometry builder (exact world-taste trees.js)
interface V3 {
  x: number;
  y: number;
  z: number;
}
const V = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
const vAdd = (a: V3, b: V3): V3 => V(a.x + b.x, a.y + b.y, a.z + b.z);
const vSub = (a: V3, b: V3): V3 => V(a.x - b.x, a.y - b.y, a.z - b.z);
const vMul = (a: V3, s: number): V3 => V(a.x * s, a.y * s, a.z * s);
const vCross = (a: V3, b: V3): V3 => V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const vNorm = (a: V3): V3 => {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return V(a.x / l, a.y / l, a.z / l);
};

class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  n = 0;

  vert(p: V3, n: V3, u: number, v: number): number {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    return this.n++;
  }

  toMesh(): Mesh {
    return {
      positions: new Float32Array(this.pos),
      normals: new Float32Array(this.nor),
      uvs: new Float32Array(this.uv),
      indices: new Uint32Array(this.idx),
    };
  }
}

function tube(geo: GeoBuilder, pts: V3[], radii: number[], sides = 7) {
  const base = geo.n;
  for (let i = 0; i < pts.length; i++) {
    const t = vNorm(i < pts.length - 1 ? vSub(pts[i + 1], pts[i]) : vSub(pts[i], pts[i - 1]));
    const a = Math.abs(t.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0);
    const b1 = vNorm(vCross(a, t));
    const b2 = vCross(t, b1);
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const n = vAdd(vMul(b1, Math.cos(ang)), vMul(b2, Math.sin(ang)));
      geo.vert(vAdd(pts[i], vMul(n, radii[i])), n, s / sides, i / (pts.length - 1));
    }
  }
  for (let i = 0; i < pts.length - 1; i++) {
    for (let s = 0; s < sides; s++) {
      const a = base + i * (sides + 1) + s;
      const b = a + sides + 1;
      geo.idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
}

/**
 * Leaf card with spherical crown volume normal baked into vertex normals
 * (exact world-taste trees.js: 80% outward from crown centre + 20% card facing).
 */
function card(geo: GeoBuilder, p: V3, out: V3, size: number, rng: Rng, crownC: V3, droop = 0) {
  const cardN = vNorm(vAdd(out, V((rng.next() - 0.5) * 0.8, (rng.next() - 0.2) * 0.8, (rng.next() - 0.5) * 0.8)));
  const a = Math.abs(cardN.y) < 0.95 ? V(0, 1, 0) : V(1, 0, 0);
  const right = vNorm(vCross(a, cardN));
  const up = vNorm(vCross(cardN, right));
  const spin = rng.next() * Math.PI * 2;
  const r = vMul(vAdd(vMul(right, Math.cos(spin)), vMul(up, Math.sin(spin))), size / 2);
  const u2 = vMul(vAdd(vMul(up, Math.cos(spin)), vMul(right, -Math.sin(spin))), size / 2);
  u2.y -= droop * size * 0.3;
  const corners = [
    vSub(vSub(p, r), u2),
    vSub(vAdd(p, r), u2),
    vAdd(vAdd(p, r), u2),
    vAdd(vSub(p, r), u2),
  ];
  const uvs: [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const base = geo.n;
  for (let i = 0; i < 4; i++) {
    const cp = corners[i];
    const radial = vNorm(vSub(cp, crownC));
    const vn = vNorm(vAdd(vMul(radial, 0.8), vMul(cardN, 0.2)));
    geo.vert(cp, vn, uvs[i][0], uvs[i][1]);
  }
  geo.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

interface Spec {
  kind: "conifer" | "broadleaf";
  height: [number, number];
  crown: number;
  radius: number;
  leaf: number;
  leafDry: number;
  bark: `#${string}`;
}

const SPECIES: Record<ValleySpecies, Spec> = {
  pine: { kind: "conifer", height: [14, 22], crown: 0.72, radius: 0.2, leaf: 0x3a4a26, leafDry: 0x5d5a2c, bark: "#5a4636" },
  spruce: { kind: "conifer", height: [10, 18], crown: 0.86, radius: 0.24, leaf: 0x26361f, leafDry: 0x3a4628, bark: "#4a3a2e" },
  birch: { kind: "broadleaf", height: [9, 14], crown: 0.6, radius: 0.13, leaf: 0x7f8a3a, leafDry: 0xb59a48, bark: "#cfc8b8" },
};

function growTree(spec: Spec, seed: number, sparse = 1): { trunk: Mesh; leaves: Mesh } {
  const rng = new Rng(seed);
  const sides = sparse < 1 ? 4 : 7;
  const enlarge = 1 / Math.sqrt(sparse);
  const bark = new GeoBuilder();
  const leaves = new GeoBuilder();
  const H = 1;
  const lean = V((rng.next() - 0.5) * 0.04, 0, (rng.next() - 0.5) * 0.04);
  const spine: V3[] = [];
  const radii: number[] = [];
  for (let i = 0; i <= 6; i++) {
    const f = i / 6;
    spine.push(V(lean.x * f * f + (rng.next() - 0.5) * 0.006, f * H, lean.z * f * f + (rng.next() - 0.5) * 0.006));
    radii.push(spec.radius * 0.06 * (1 - f * 0.85) + 0.002);
  }
  tube(bark, spine, radii, sides);
  const crownBase = H * (1 - spec.crown);
  if (spec.kind === "conifer") {
    const tiers = 14;
    for (let t = 0; t < tiers; t++) {
      const f = t / (tiers - 1);
      const y = crownBase + f * (H - crownBase) * 0.96;
      const reach = (1 - f) ** 0.9 * 0.2 + 0.02;
      const cards = Math.max(2, Math.round((5 + (1 - f) * 7) * sparse));
      for (let k = 0; k < cards; k++) {
        const a = (k / cards) * Math.PI * 2 + rng.next() * 0.6 + t;
        const out = V(Math.cos(a), -0.15, Math.sin(a));
        const r = reach * (0.45 + rng.next() * 0.6);
        const p = V(Math.cos(a) * r, y - r * 0.25, Math.sin(a) * r);
        card(leaves, p, out, (reach * 1.25 + 0.05) * enlarge, rng, V(0, y + 0.04, 0), 0.6);
      }
    }
  } else {
    const balls: [V3, number][] = [];
    const limbs = 4 + Math.floor(rng.next() * 3);
    for (let l = 0; l < limbs; l++) {
      const f = 0.25 + (l / limbs) * 0.6;
      const y0 = crownBase + f * (H - crownBase) * 0.7;
      const a = rng.next() * Math.PI * 2;
      const len = 0.12 + rng.next() * 0.12;
      const tip = V(Math.cos(a) * len, y0 + len * 0.9, Math.sin(a) * len);
      if (sparse === 1) {
        tube(
          bark,
          [V(0, y0, 0), V(tip.x * 0.5, (y0 + tip.y) / 2 + 0.02, tip.z * 0.5), tip],
          [radii[3] * 0.55, radii[3] * 0.35, 0.002],
          5,
        );
      }
      balls.push([tip, 0.1 + rng.next() * 0.06]);
    }
    balls.push([V(0, H * 0.9, 0), 0.14]);
    const crownC = V(0, crownBase + (H - crownBase) * 0.55, 0);
    for (const [c, r] of balls) {
      const count = Math.max(3, Math.round(r * 260 * sparse));
      for (let k = 0; k < count; k++) {
        const d = vNorm(V(rng.next() * 2 - 1, rng.next() * 2 - 1, rng.next() * 2 - 1));
        const p = vAdd(c, vMul(d, r * Math.cbrt(rng.next())));
        const out = vNorm(vSub(p, crownC));
        card(leaves, p, out, (0.13 + rng.next() * 0.06) * enlarge, rng, crownC);
      }
    }
  }
  return { trunk: bark.toMesh(), leaves: leaves.toMesh() };
}

function solidTree(spec: Spec, seed: number): { trunk: Mesh; leaves: Mesh } {
  const rng = new Rng(seed);
  const bark = new GeoBuilder();
  const leaves = new GeoBuilder();
  const H = 1;
  const crownBase = H * (1 - spec.crown);
  tube(bark, [V(0, 0, 0), V(0, crownBase + 0.1, 0)], [spec.radius * 0.06, spec.radius * 0.04], 3);
  const sides = 9;
  if (spec.kind === "conifer") {
    for (let t = 0; t < 3; t++) {
      const y0 = crownBase + t * (H - crownBase) * 0.27;
      const y1 = y0 + (H - crownBase) * (0.52 - t * 0.04);
      const r = 0.21 * (1 - t * 0.27);
      const apex = leaves.vert(V(0, t === 2 ? H : y1, 0), V(0, 1, 0), 0.5, 1);
      const ring: number[] = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2 + t * 0.7;
        const rr = r * (k % 2 ? 0.72 : 1) * (0.9 + rng.next() * 0.2);
        const droop = k % 2 ? 0 : r * 0.35;
        ring.push(
          leaves.vert(
            V(Math.cos(a) * rr, y0 - droop, Math.sin(a) * rr),
            vNorm(V(Math.cos(a), 0.55, Math.sin(a))),
            (k / sides) * 3,
            t / 3,
          ),
        );
      }
      for (let k = 0; k < sides; k++) leaves.idx.push(ring[k], apex, ring[k + 1]);
    }
  } else {
    const cy = crownBase + (H - crownBase) * 0.55;
    const ry = (H - crownBase) * 0.55;
    const rx = 0.26;
    const rows = 5;
    const grid: { i: number; bulge: number }[][] = [];
    for (let i = 0; i <= rows; i++) {
      const phi = (i / rows) * Math.PI;
      const row: { i: number; bulge: number }[] = [];
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const bulge = k === sides ? (grid[i]?.[0]?.bulge ?? 1) : 0.82 + rng.next() * 0.3;
        const d = V(Math.sin(phi) * Math.cos(a), Math.cos(phi), Math.sin(phi) * Math.sin(a));
        const pnt = V(d.x * rx * bulge, cy + d.y * ry * bulge, d.z * rx * bulge);
        row.push({ i: leaves.vert(pnt, d, (k / sides) * 3, (i / rows) * 2), bulge });
      }
      row[sides].bulge = row[0].bulge;
      grid.push(row);
    }
    for (let i = 0; i < rows; i++) {
      for (let k = 0; k < sides; k++) {
        const a = grid[i][k].i;
        const b = grid[i + 1][k].i;
        const c = grid[i][k + 1].i;
        const d = grid[i + 1][k + 1].i;
        leaves.idx.push(a, c, b, c, d, b);
      }
    }
  }
  return { trunk: bark.toMesh(), leaves: leaves.toMesh() };
}

/** Curved 4-segment tapered grass blade matching world-taste grass.js (full width ~0.064m, height 1m, upward-biased normals). */
function grassBladeGlb(): string {
  const geo = new GeoBuilder();
  const segs = 4;
  const halfW = 0.032; // full width 6.4 cm at root (world-taste: 2 * 0.022..0.040)
  const lean = 0.24;
  const nor = vNorm(V(0, 1, 0.35));
  for (let i = 0; i < segs; i++) {
    const f = i / segs;
    const w = halfW * (1 - f) ** 0.7;
    const z = lean * f * f;
    const y = f * (1 - lean * lean * f * f * 0.35);
    geo.vert(V(-w, y, z), nor, 0, f);
    geo.vert(V(w, y, z), nor, 1, f);
  }
  geo.vert(V(0, 1 - lean * lean * 0.35, lean), nor, 0.5, 1);
  for (let i = 0; i < segs - 1; i++) {
    const a = i * 2;
    geo.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const t = (segs - 1) * 2;
  geo.idx.push(t, t + 1, t + 2);
  return glbDataUri(toGlb([{ name: "blade", mesh: geo.toMesh() }], { quantize: false }));
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Exact world-taste grass scatter (center [10,0], radius 85, density 34, seed 7). */
function buildValleyGrass(): Node {
  const { center, radius, density, height } = GRASS_PATCH;
  const tile = 8;
  const rng = new Rng(7);
  const tiles = Math.ceil((radius * 2) / tile);
  const list: Instance[] = [];
  const dryCol = lin(0xa48f52);
  const midCol = lin(0x6f7d34);
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const x0 = center[0] - radius + tx * tile;
      const z0 = center[1] - radius + ty * tile;
      const cx = x0 + tile / 2;
      const cz = z0 + tile / 2;
      const d = Math.hypot(cx - center[0], cz - center[1]);
      if (d > radius + tile) continue;
      const falloff = 1 / (1 + (d / 18) ** 2);
      const count = Math.round(density * tile * tile * Math.max(falloff, 0.05));
      for (let i = 0; i < count; i++) {
        const x = x0 + rng.next() * tile;
        const z = z0 + rng.next() * tile;
        const r = Math.hypot(x - center[0], z - center[1]);
        const wobble = worldNoise.fbm(x / 30, z / 30, 2) * 0.5;
        const edge = 1 - smoothstep(radius * (0.55 + wobble * 0.5), radius * (0.95 + wobble * 0.3), r);
        const grow = grassAt(x, z, slopeAt(x, z)) * edge;
        if (grow <= 0.02 || rng.next() > grow * 1.15) continue;
        const clump = worldNoise.fbm(x / 6, z / 6, 2) * 0.5 + 0.5;
        const scale = 1 + Math.min(d / 60, 1) * 0.5;
        const hgt = (height[0] + (height[1] - height[0]) * clump * Math.sqrt(rng.next())) * scale * (0.35 + 0.65 * grow);
        const y = heightAt(x, z) - 0.04;
        const yaw = rng.next() * 360;
        const widthScale = ((0.022 + rng.next() * 0.018) * scale) / 0.032;
        const drySeed = clump * 0.6 + rng.next() * 0.4;
        const dryness = smoothstep(0.55, 0.95, drySeed) * 0.7;
        const shade = (drySeed - 0.5) * 0.3 + 1;
        // Exact world-taste grass.js mid->dry colour with per-blade shade variation.
        const cr = (midCol[0] + (dryCol[0] - midCol[0]) * dryness) * shade;
        const cg = (midCol[1] + (dryCol[1] - midCol[1]) * dryness) * shade;
        const cb = (midCol[2] + (dryCol[2] - midCol[2]) * dryness) * shade;
        const tilt = (0.15 + rng.next() * 0.45) * 18;
        list.push({
          position: [r2(x), r2(y), r2(z)],
          rotation: [r2(tilt), r2(yaw), 0],
          scale: [r2(widthScale), r2(hgt), r2(widthScale)],
          color: linToHex(clamp(cr, 0, 1), clamp(cg, 0, 1), clamp(cb, 0, 1)),
        });
      }
    }
  }
  return {
    mesh: {
      geometry: { model: { src: grassBladeGlb() } },
      material: "grass",
      cast_shadows: false,
      receive_shadows: true,
      instances: { list },
    },
  };
}

/** Exact world-taste scatterTrees + 3-tier LOD + 3 variants per species. */
export function valleyPlants(): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const nodes: Record<string, Node> = {
    grass_meadow: buildValleyGrass(),
  };
  const materials: Record<string, Material> = {};

  // Exact world-taste scatterTrees (bounds [-1500..1500], spacing 11, clumping 1, seed 5).
  const scatterRng = new Rng(5);
  const trees: { x: number; z: number; species: ValleySpecies; scale: number }[] = [];
  for (let z = -1500; z < 1500; z += TREES_CFG.spacing) {
    for (let x = -1500; x < 1500; x += TREES_CFG.spacing) {
      const px = x + (scatterRng.next() - 0.5) * TREES_CFG.spacing * 1.6;
      const pz = z + (scatterRng.next() - 0.5) * TREES_CFG.spacing * 1.6;
      const clump = worldNoise.fbm(px / 140, pz / 140, 3) * 0.9 + 0.5;
      if (scatterRng.next() > treeAt(px, pz, slopeAt(px, pz)) * (1 + (clump * 1.6 - 1) * TREES_CFG.clumping)) continue;
      trees.push({ x: px, z: pz, species: treeSpecies(px, pz, scatterRng), scale: 0.75 + scatterRng.next() * 0.5 });
    }
  }

  // Exact world-taste LOD bucketing: 3 variants × 3 tiers (near / mid / solid).
  const seed = 3;
  const variants = 3;
  const rng = new Rng(seed);
  const lodCenters: [number, number, number, number][] = [
    [GRASS_PATCH.center[0], GRASS_PATCH.center[1], TREES_CFG.near, TREES_CFG.solid],
    ...valleyLodCenters,
  ];
  const buckets = new Map<string, typeof trees>();
  for (const t of trees) {
    let far = 2;
    for (const [cx, cz, nearR, solidR] of lodCenters) {
      const d = Math.hypot(t.x - cx, t.z - cz);
      const tier = d > solidR ? 2 : d > nearR ? 1 : 0;
      if (tier < far) far = tier;
    }
    const key = `${t.species}:${Math.floor(rng.next() * variants)}:${far}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(t);
  }

  // Species materials (only emit solid material if a tier-2 bucket exists for that species).
  for (const sp of ["pine", "spruce", "birch"] as ValleySpecies[]) {
    const spec = SPECIES[sp];
    materials[`${sp}_bark`] = barkCustomMaterial(spec.bark);
    materials[`${sp}_leaf`] = leafCardCustomMaterial(spec.kind, "#ffffff");
    if ([...buckets.keys()].some((k) => k.startsWith(`${sp}:`) && k.endsWith(":2"))) {
      materials[`${sp}_leaf_solid`] = leafSolidCustomMaterial("#ffffff");
    }
  }

  for (const [key, list] of buckets) {
    const [sp, variantStr, farStr] = key.split(":") as [ValleySpecies, string, string];
    const spec = SPECIES[sp];
    const variant = Number(variantStr);
    const far = Number(farStr);
    const protoSeed = seed * 101 + variant * 17 + sp.length;
    const { trunk, leaves } = far === 2 ? solidTree(spec, protoSeed) : growTree(spec, protoSeed, far === 1 ? 0.45 : 1);
    const trunkSrc = glbDataUri(toGlb([{ name: `t_${sp}_${variant}_${far}`, mesh: trunk }], { quantize: false }));
    const leafSrc = glbDataUri(toGlb([{ name: `l_${sp}_${variant}_${far}`, mesh: leaves }], { quantize: false }));

    const leafLin = lin(spec.leaf);
    const dryLin = lin(spec.leafDry);
    const trunkInst: Instance[] = [];
    const leafInst: Instance[] = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const h = (spec.height[0] + (spec.height[1] - spec.height[0]) * rng.next()) * t.scale;
      const w = h * (0.85 + rng.next() * 0.3);
      const y = heightAt(t.x, t.z) - 0.15;
      const pos: [number, number, number] = [r2(t.x), r2(y), r2(t.z)];
      const scl: [number, number, number] = [r2(w), r2(h), r2(w)];
      const shade = 0.85 + rng.next() * 0.3;
      // Per-tree species variation (trees.js line 261 + 348): keep fresh olive-green core on birches.
      const own = ((Math.sin((i + 7) * 127.1 + variant * 31.7) * 43758.5453) % 1 + 1) % 1;
      const mixAmt = sp === "birch" ? own * 0.16 : own * 0.28;
      const cr = (leafLin[0] + (dryLin[0] - leafLin[0]) * mixAmt) * shade;
      const cg = (leafLin[1] + (dryLin[1] - leafLin[1]) * mixAmt) * shade;
      const cb = (leafLin[2] + (dryLin[2] - leafLin[2]) * mixAmt) * shade;
      trunkInst.push({ position: pos, scale: scl });
      leafInst.push({ position: pos, scale: scl, color: linToHex(cr, cg, cb) });
    }
    const id = `${sp}_${variant}_${far}`;
    nodes[`${id}_trunk`] = {
      mesh: {
        geometry: { model: { src: trunkSrc } },
        material: `${sp}_bark`,
        cast_shadows: far === 0,
        receive_shadows: true,
        instances: { list: trunkInst },
      },
    };
    nodes[`${id}_leaves`] = {
      mesh: {
        geometry: { model: { src: leafSrc } },
        material: far === 2 ? `${sp}_leaf_solid` : `${sp}_leaf`,
        cast_shadows: far === 0 || far === 2,
        receive_shadows: true,
        instances: { list: leafInst },
      },
    };
  }

  return { nodes, materials };
}

const lakeKeepout = (center: [number, number], radius: number) => [{ center, radius }];

export function meadowPlants(): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const lake = MEADOW.lake;
  const grass = grassNodes("grass", {
    terrain: "ground",
    count: 6000,
    height: [0.28, 0.62],
    width: 0.034,
    minY: lake.level + 0.3,
    maxSlope: 30,
    clump: 0.35,
    area: [70, 70],
    exclude: lakeKeepout(lake.center, lake.radius * 1.08),
    seed: 8,
  });
  const pine = treeStand("pine", {
    terrain: "ground",
    species: "pine",
    count: 28,
    detail: "layered",
    minY: lake.level + 0.8,
    maxSlope: 34,
    clump: 0.65,
    exclude: lakeKeepout(lake.center, lake.radius * 1.1),
    seed: 31,
    wind: true,
  });
  const birch = treeStand("birch", {
    terrain: "ground",
    species: "birch",
    count: 18,
    detail: "layered",
    minY: lake.level + 0.55,
    maxSlope: 26,
    clump: 0.5,
    area: [100, 100],
    seed: 33,
    wind: true,
  });
  return {
    nodes: { ...grass, ...pine.nodes, ...birch.nodes },
    materials: { ...pine.materials, ...birch.materials },
  };
}
