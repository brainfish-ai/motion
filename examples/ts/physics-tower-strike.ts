/**
 * Medieval stone keep struck by a falling highland granite boulder (v6).
 *
 * - A ~10.4 m medieval border peel keep built from ~1,850 individual dynamic
 *   rough-hewn & chipped quarry-stone blocks (real ashlar scale ~0.38–0.72 m ×
 *   0.28 m × 0.38 m plus irregular faceted inner-core fieldstones at 2,400 kg/m³,
 *   solid stone volume ~102 m³ matching a plausible collapsed talus heap, visible
 *   mortar recesses, bridged arrow slits, stepped corner buttresses, corbel
 *   stringcourse, and crenellated battlements) stands atop a rocky Scottish
 *   highland knoll.
 * - Multi-map ground environment mixing three Nano Banana 3 ground PBR sets
 *   (rocky highland moorland, mossy meadow turf blankets, and granite scree
 *   beds) with world-space 3D fBm macro breakup, displaced knoll relief,
 *   fractured bedrock outcrops (`collider: "mesh"`), and instanced 3D granite
 *   scree rocks and 16-blade highland grass tufts.
 * - A believable ~3.5 m heavy highland granite boulder (`collider: "convex"`,
 *   subdiv 4, 220 t) punches slowly in and through the mid-shaft wall, triggers
 *   a crisp seismic camera shake, and ends partly buried inside the collapsed
 *   masonry talus mound with nothing perched atop it.
 *
 * Textures generated with Nano Banana 3 (see
 * `apps/docs/public/showcase/physics-tower-strike/LICENSE.md`).
 *
 * Usage:
 *   node examples/ts/physics-tower-strike.ts > tower-strike.json
 *   node examples/ts/physics-tower-strike.ts --local > tower-strike.json
 *   node examples/ts/physics-tower-strike.ts --write-glb
 *   motion-sdk render tower-strike.json --export film
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  defineScene,
  key,
  track,
  type Color,
  type Instance,
  type Material,
  type Node,
  type Scene,
  type Texture,
  type Vec3,
} from "@motion-sdk/scene";
import { glbDataUri, poly, quadSphere, toGlb, toMesh, type Mesh, type Poly, type V3 } from "@motion-sdk/scene/model";

export const ASSETS = "/showcase/physics-tower-strike";

const DURATION = 11.0;
const TERRAIN_SIZE = 280;
const TERRAIN_SCALE = 58;
const TERRAIN_BASE_Y = -1.8;
const HILL_TOP_Y = 2.9; // 4.7 m rise above moorland with gentler rubble-catching apron
const PLINTH_TOP_Y = 3.85;
const STONE_DENSITY = 2400; // kg/m^3 real dressed limestone density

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
  let h =
    Math.imul(x, 374761393) ^
    Math.imul(y, 668265263) ^
    Math.imul(z, 2147483647) ^
    Math.imul(seed, 1274126177);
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

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function rgbHex(r: number, g: number, b: number): Color {
  const h = (x: number) =>
    Math.round(clamp01(x) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const k = clamp01(t);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/**
 * Builds an irregular, rough-hewn & hand-chipped quarry-stone block mesh
 * centered at the origin with exact metric box UVs (`uvPerMetre` tiles/m).
 *
 * Uses a 6x4x5 surface grid with multi-octave split-rock face displacement,
 * subtle wedge skew, and 3-5 asymmetric corner/edge cleavage spalls so stones
 * read as genuine rough-quarried masonry rather than factory-cut rectangles.
 * All sculpted vertices are clamped strictly inside `[-sx/2..sx/2]`, guaranteeing
 * the rendered mesh never inflates beyond its physics box collider.
 */
function buildChippedAshlarMesh(
  size: Vec3,
  seed: number,
  uvPerMetre = 0.90,
  roughness = 1.0,
): Mesh {
  const rand = mulberry32(seed * 7919 + 13);
  const [sx, sy, sz] = size;
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const bx = Math.min(0.028 * roughness, sx * 0.11);
  const by = Math.min(0.022 * roughness, sy * 0.11);
  const bz = Math.min(0.028 * roughness, sz * 0.11);

  const xs = [-hx, -hx + bx, -hx * 0.34, hx * 0.34, hx - bx, hx];
  const ys = [-hy, -hy + by, hy - by, hy];
  const zs = [-hz, -hz + bz, 0, hz - bz, hz];
  const nx = xs.length;
  const ny = ys.length;
  const nz = zs.length;

  // Asymmetric quarry wedge skew & face lean so opposing faces aren't parallel machine planes.
  const taperX = (rand() - 0.5) * 0.14 * roughness;
  const taperZ = (rand() - 0.5) * 0.15 * roughness;
  const skewY = (rand() - 0.5) * 0.08 * roughness;

  // 5-9 seeded corner/edge spall planes cleaving real chipped chunks off corners, edges & shoulders.
  const chipCount = 5 + Math.floor(rand() * 3) + (roughness > 1.3 ? 2 : 0);
  const chipPlanes: { n: V3; d: number }[] = [];
  for (let c = 0; c < chipCount; c++) {
    const sxSign = rand() < 0.5 ? 1 : -1;
    const sySign = rand() < 0.5 ? 1 : -1;
    const szSign = rand() < 0.5 ? 1 : -1;
    // Mix corner chips (all 3 axes) and spalled edge chips (2 axes)
    const isCorner = rand() < 0.62;
    let cx = sxSign * (0.48 + rand() * 0.72);
    let cy = (isCorner || rand() < 0.50 ? sySign : 0) * (0.42 + rand() * 0.68);
    let cz = (isCorner || cy === 0 ? szSign : 0) * (0.48 + rand() * 0.72);
    const l = Math.hypot(cx, cy, cz) || 1;
    cx /= l;
    cy /= l;
    cz /= l;
    // Support distance of the clean box along this outward chip normal
    const support = Math.abs(cx) * hx + Math.abs(cy) * hy + Math.abs(cz) * hz;
    const depth = (0.044 + rand() * 0.068) * roughness;
    chipPlanes.push({ n: [cx, cy, cz], d: Math.max(0.055, support - depth) });
  }

  const verts: V3[] = [];
  const idxMap = new Map<string, number>();
  const key3 = (i: number, j: number, k: number) => `${i},${j},${k}`;

  const getVert = (i: number, j: number, k: number): number => {
    const id = key3(i, j, k);
    const hit = idxMap.get(id);
    if (hit !== undefined) return hit;

    let x = xs[i]!;
    let y = ys[j]!;
    let z = zs[k]!;

    const onX = i === 0 || i === nx - 1;
    const onY = j === 0 || j === ny - 1;
    const onZ = k === 0 || k === nz - 1;
    const edgeCount = (onX ? 1 : 0) + (onY ? 1 : 0) + (onZ ? 1 : 0);

    // Pull chamfered 12 edges & 8 corners cleanly inward along each active face normal.
    if (edgeCount >= 2) {
      const pull = edgeCount === 3 ? 0.78 : 0.58;
      if (onX) x -= Math.sign(x) * bx * pull;
      if (onY) y -= Math.sign(y) * by * pull;
      if (onZ) z -= Math.sign(z) * bz * pull;
    }

    // Hand-quarried taper/skew (trimmed inward so nothing exceeds the box collider)
    const uX = x / Math.max(hx, 1e-4);
    const uY = y / Math.max(hy, 1e-4);
    const uZ = z / Math.max(hz, 1e-4);
    x *= 1 - Math.max(0, taperX * uZ + skewY * uY);
    z *= 1 - Math.max(0, taperZ * uX - skewY * uY);
    y *= 1 - Math.max(0, (taperX * 0.45) * uX + (taperZ * 0.35) * uZ);

    // Bold rough-hewn split-stone relief on all faces; softer bedding on ±Y so intact courses still seat.
    const n1 = valueNoise3(x * 5.2 + 3.1, y * 6.0 + 5.7, z * 5.2 + 9.3, seed) - 0.5;
    const n2 = valueNoise3(x * 12.8 + 13.4, y * 12.8 + 2.2, z * 12.8 + 17.8, seed + 53) - 0.5;
    const ridge = (1 - Math.abs(n1 * 2)) - 0.5;
    const faceAmp = 0.032 * roughness;
    const bedAmp = (roughness > 1.3 ? 0.022 : 0.011) * roughness;

    if (onX) x += Math.sign(x) * (n1 * faceAmp + ridge * faceAmp * 0.65 + n2 * 0.012 * roughness);
    if (onZ) z += Math.sign(z) * (n1 * faceAmp + ridge * faceAmp * 0.65 + n2 * 0.012 * roughness);
    if (onY) y += Math.sign(y) * (n1 * bedAmp + ridge * bedAmp * 0.45 + n2 * 0.006 * roughness);

    // Apply asymmetric corner/edge fracture spall planes
    for (const pl of chipPlanes) {
      const proj = x * pl.n[0] + y * pl.n[1] + z * pl.n[2];
      if (proj > pl.d) {
        const cut = (proj - pl.d) * 0.92;
        x -= pl.n[0] * cut;
        y -= pl.n[1] * cut;
        z -= pl.n[2] * cut;
      }
    }

    // Strict clamp inside physics box extents so rendered volume NEVER inflates past collider.
    x = Math.max(-hx, Math.min(hx, x));
    y = Math.max(-hy, Math.min(hy, y));
    z = Math.max(-hz, Math.min(hz, z));

    const outIdx = verts.length;
    verts.push([x, y, z]);
    idxMap.set(id, outIdx);
    return outIdx;
  };

  const faces: number[][] = [];
  const addQuad = (a: number, b: number, c: number, d: number) => {
    faces.push([a, b, c, d]);
  };

  // +Z (front) and -Z (back)
  for (let i = 0; i < nx - 1; i++) {
    for (let j = 0; j < ny - 1; j++) {
      addQuad(
        getVert(i, j, nz - 1),
        getVert(i + 1, j, nz - 1),
        getVert(i + 1, j + 1, nz - 1),
        getVert(i, j + 1, nz - 1),
      );
      addQuad(
        getVert(i + 1, j, 0),
        getVert(i, j, 0),
        getVert(i, j + 1, 0),
        getVert(i + 1, j + 1, 0),
      );
    }
  }
  // +X (right) and -X (left)
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      addQuad(
        getVert(nx - 1, j, k + 1),
        getVert(nx - 1, j, k),
        getVert(nx - 1, j + 1, k),
        getVert(nx - 1, j + 1, k + 1),
      );
      addQuad(
        getVert(0, j, k),
        getVert(0, j, k + 1),
        getVert(0, j + 1, k + 1),
        getVert(0, j + 1, k),
      );
    }
  }
  // +Y (top) and -Y (bottom)
  for (let i = 0; i < nx - 1; i++) {
    for (let k = 0; k < nz - 1; k++) {
      addQuad(
        getVert(i, ny - 1, k + 1),
        getVert(i + 1, ny - 1, k + 1),
        getVert(i + 1, ny - 1, k),
        getVert(i, ny - 1, k),
      );
      addQuad(
        getVert(i, 0, k),
        getVert(i + 1, 0, k),
        getVert(i + 1, 0, k + 1),
        getVert(i, 0, k + 1),
      );
    }
  }

  const m = toMesh(poly(verts, faces), { crease: 34, uv: "box" });
  const scaledUvs = new Float32Array(m.uvs.length);
  const uShift = hash3(seed, 17, 3, 991);
  const vShift = hash3(seed, 41, 7, 991);
  for (let i = 0; i < m.uvs.length; i += 2) {
    scaledUvs[i] = m.uvs[i]! * uvPerMetre + uShift;
    scaledUvs[i + 1] = m.uvs[i + 1]! * uvPerMetre + vShift;
  }
  return {
    positions: m.positions,
    normals: m.normals,
    uvs: scaledUvs,
    indices: m.indices,
  };
}

/**
 * Builds an angular multi-faceted highland granite rock mesh (planar cleavage
 * cuts + multi-octave ridged displacement + world-scaled box UVs).
 */
function buildGraniteRockMesh(opts: {
  radius: number;
  subdiv: number;
  stretch: Vec3;
  uvScale: number;
  seed: number;
  cleavagePlanes: number;
  jaggedness?: number;
  crease?: number;
  cutBlend?: number;
}): Mesh {
  const rand = mulberry32(opts.seed);
  const jag = opts.jaggedness ?? 0.22;
  const planes: { n: V3; d: number }[] = [];
  for (let i = 0; i < opts.cleavagePlanes; i++) {
    const theta = rand() * Math.PI * 2;
    const z = rand() * 2 - 1;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    planes.push({
      n: [r * Math.cos(theta), z, r * Math.sin(theta)],
      d: opts.radius * (0.78 + rand() * 0.18),
    });
  }

  const base: Poly = quadSphere(opts.radius, opts.subdiv);
  const verts: V3[] = base.verts.map(([vx, vy, vz]) => {
    const len = Math.hypot(vx, vy, vz) || 1;
    const nx = vx / len;
    const ny = vy / len;
    const nz = vz / len;

    const f1 = valueNoise3(nx * 2.4 + 5, ny * 2.4 + 3, nz * 2.4 + 7, opts.seed);
    const f2 = valueNoise3(nx * 6.0 + 11, ny * 6.0 + 13, nz * 6.0 + 17, opts.seed + 31);
    const f3 = valueNoise3(nx * 13.0 + 23, ny * 13.0 + 19, nz * 13.0 + 29, opts.seed + 67);
    const ridge = 1 - Math.abs(f1 * 2 - 1);
    const disp = 0.84 + jag * ridge + 0.11 * (f2 - 0.5) + 0.05 * (f3 - 0.5);
    let px = vx * disp;
    let py = vy * disp;
    let pz = vz * disp;

    const cutBlend = opts.cutBlend ?? 0.64;
    for (const pl of planes) {
      const proj = px * pl.n[0] + py * pl.n[1] + pz * pl.n[2];
      if (proj > pl.d) {
        const cut = (proj - pl.d) * cutBlend;
        px -= pl.n[0] * cut;
        py -= pl.n[1] * cut;
        pz -= pl.n[2] * cut;
      }
    }

    return [px * opts.stretch[0], py * opts.stretch[1], pz * opts.stretch[2]];
  });

  // Smooth area-weighted vertex normals across the whole rock so no faceted triangle quilting shows.
  const smoothN: [number, number, number][] = verts.map(() => [0, 0, 0]);
  for (const face of base.faces) {
    const a = verts[face[0]!]!;
    const b = verts[face[1]!]!;
    const c = verts[face[2]!]!;
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    for (const vi of face) {
      smoothN[vi]![0] += nx;
      smoothN[vi]![1] += ny;
      smoothN[vi]![2] += nz;
    }
  }
  for (const n of smoothN) {
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= l;
    n[1] /= l;
    n[2] /= l;
  }

  // Assign each quad to its UNDISPLACED cube-sphere face (0..5) so tangent-space UVs never
  // jump axes across diagonal facets inside a face (eliminating triangular normal-map quilting).
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const vertMap = new Map<string, number>();

  for (const face of base.faces) {
    let cx = 0, cy = 0, cz = 0;
    for (const vi of face) {
      const bv = base.verts[vi]!;
      cx += bv[0];
      cy += bv[1];
      cz += bv[2];
    }
    const ax = Math.abs(cx), ay = Math.abs(cy), az = Math.abs(cz);
    const axis = ax >= ay && ax >= az ? (cx >= 0 ? 0 : 1) : ay >= az ? (cy >= 0 ? 2 : 3) : (cz >= 0 ? 4 : 5);

    const outIds: number[] = [];
    for (const vi of face) {
      const key = `${vi}_${axis}`;
      let idx = vertMap.get(key);
      if (idx === undefined) {
        idx = positions.length / 3;
        vertMap.set(key, idx);
        const p = verts[vi]!;
        const n = smoothN[vi]!;
        positions.push(p[0], p[1], p[2]);
        normals.push(n[0], n[1], n[2]);
        const bv = base.verts[vi]!;
        let u = 0, v = 0;
        if (axis === 0) { u = -bv[2]; v = bv[1]; }
        else if (axis === 1) { u = bv[2]; v = bv[1]; }
        else if (axis === 2) { u = bv[0]; v = -bv[2]; }
        else if (axis === 3) { u = bv[0]; v = bv[2]; }
        else if (axis === 4) { u = bv[0]; v = bv[1]; }
        else { u = -bv[0]; v = bv[1]; }
        uvs.push(u * opts.uvScale, v * opts.uvScale);
      }
      outIds.push(idx);
    }
    for (let k = 1; k + 1 < outIds.length; k++) {
      indices.push(outIds[0]!, outIds[k]!, outIds[k + 1]!);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

function buildGraniteRockGlb(opts: Parameters<typeof buildGraniteRockMesh>[0] & { name: string }): string {
  return glbDataUri(toGlb([{ name: opts.name, mesh: buildGraniteRockMesh(opts) }], { quantize: true }));
}

/**
 * Builds a 3D multi-blade highland grass & sedge clump (9 curved tapered
 * double-sided blades fanning naturally from a tight root crown) for instanced
 * hillside ground cover.
 */
function buildGrassTuftMesh(seed = 771): Mesh {
  const rand = mulberry32(seed);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const blades = 16;

  for (let b = 0; b < blades; b++) {
    const az = (b / blades) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const rad = 0.02 + rand() * 0.16;
    const h = 0.14 + rand() * 0.24;
    const w0 = 0.017 + rand() * 0.011;
    const lean = 0.14 + rand() * 0.26;
    const cx = Math.cos(az);
    const sz = Math.sin(az);
    const tx = -sz;
    const tz = cx;

    const baseV = positions.length / 3;
    const segs = 3;
    for (let s = 0; s <= segs; s++) {
      const k = s / segs;
      const w = w0 * (1 - k * 0.90);
      // Graceful arching moorland sedge droop toward tip
      const y = h * (k - 0.22 * k * k * k);
      const bend = k * k * lean;
      const px = cx * (rad + bend);
      const pz = sz * (rad + bend);
      const nx = cx * 0.40;
      const ny = 0.91;
      const nz = sz * 0.40;

      if (s === segs) {
        positions.push(px, y, pz);
        normals.push(nx, ny, nz);
        uvs.push(0.5, 1.0);
      } else {
        positions.push(px - tx * w, y, pz - tz * w);
        normals.push(nx, ny, nz);
        uvs.push(0.0, k);
        positions.push(px + tx * w, y, pz + tz * w);
        normals.push(nx, ny, nz);
        uvs.push(1.0, k);
      }
    }
    for (let s = 0; s < segs - 1; s++) {
      const a = baseV + s * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const last = baseV + (segs - 1) * 2;
    indices.push(last, last + 1, last + 2);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

interface AshlarArchetype {
  name: string;
  size: Vec3;
  seed: number;
  roughness: number;
}

const ASHLAR_ARCHETYPES: AshlarArchetype[] = [
  // 6 short squarish rough-hewn quoins/stretchers (~0.38 x 0.28 x 0.38 m)
  { name: "stone_s0", size: [0.38, 0.28, 0.38], seed: 101, roughness: 0.95 },
  { name: "stone_s1", size: [0.38, 0.28, 0.38], seed: 102, roughness: 1.15 },
  { name: "stone_s2", size: [0.38, 0.28, 0.38], seed: 103, roughness: 1.05 },
  { name: "stone_s3", size: [0.38, 0.28, 0.38], seed: 104, roughness: 1.25 },
  { name: "stone_s4", size: [0.38, 0.28, 0.38], seed: 105, roughness: 1.10 },
  { name: "stone_s5", size: [0.38, 0.28, 0.38], seed: 106, roughness: 1.30 },
  // 6 medium hand-dressed irregular medieval ashlar (~0.54 x 0.28 x 0.38 m)
  { name: "stone_m0", size: [0.54, 0.28, 0.38], seed: 201, roughness: 1.00 },
  { name: "stone_m1", size: [0.54, 0.28, 0.38], seed: 202, roughness: 1.18 },
  { name: "stone_m2", size: [0.54, 0.28, 0.38], seed: 203, roughness: 1.08 },
  { name: "stone_m3", size: [0.54, 0.28, 0.38], seed: 204, roughness: 1.28 },
  { name: "stone_m4", size: [0.54, 0.28, 0.38], seed: 205, roughness: 1.12 },
  { name: "stone_m5", size: [0.54, 0.28, 0.38], seed: 206, roughness: 1.32 },
  // 6 long rough-hewn bonder/header stones (~0.72 x 0.28 x 0.38 m)
  { name: "stone_l0", size: [0.72, 0.28, 0.38], seed: 301, roughness: 0.95 },
  { name: "stone_l1", size: [0.72, 0.28, 0.38], seed: 302, roughness: 1.15 },
  { name: "stone_l2", size: [0.72, 0.28, 0.38], seed: 303, roughness: 1.05 },
  { name: "stone_l3", size: [0.72, 0.28, 0.38], seed: 304, roughness: 1.22 },
  { name: "stone_l4", size: [0.72, 0.28, 0.38], seed: 305, roughness: 1.10 },
  { name: "stone_l5", size: [0.72, 0.28, 0.38], seed: 306, roughness: 1.26 },
  // 6 heavily fractured & irregular quarry fieldstones for the lower inner wall core
  { name: "rubble_0", size: [0.46, 0.28, 0.28], seed: 401, roughness: 1.65 },
  { name: "rubble_1", size: [0.46, 0.28, 0.28], seed: 402, roughness: 1.75 },
  { name: "rubble_2", size: [0.46, 0.28, 0.28], seed: 403, roughness: 1.60 },
  { name: "rubble_3", size: [0.46, 0.28, 0.28], seed: 404, roughness: 1.80 },
  { name: "rubble_4", size: [0.46, 0.28, 0.28], seed: 405, roughness: 1.70 },
  { name: "rubble_5", size: [0.46, 0.28, 0.28], seed: 406, roughness: 1.85 },
];

/**
 * Generates the shared `tower_meshes.glb` asset holding the 24 irregular,
 * rough-hewn quarry-stone archetypes, 2 angular granite scree rock archetypes,
 * and the 16-blade 3D highland grass tuft mesh so all ~1,900 blocks, 360
 * scattered rocks, and ~2,700 grass clumps draw via GPU instancing with compact
 * scene JSON.
 */
export function buildSharedMeshesGlbBytes(): Uint8Array {
  const entries: { name: string; mesh: Mesh }[] = ASHLAR_ARCHETYPES.map((a) => ({
    name: a.name,
    mesh: buildChippedAshlarMesh(a.size, a.seed, 0.92, a.roughness),
  }));
  entries.push({
    name: "scree_0",
    mesh: buildGraniteRockMesh({
      radius: 0.45,
      subdiv: 2,
      stretch: [1.35, 0.62, 1.08],
      uvScale: 0.85,
      seed: 811,
      cleavagePlanes: 7,
      jaggedness: 0.28,
      crease: 36,
    }),
  });
  entries.push({
    name: "scree_1",
    mesh: buildGraniteRockMesh({
      radius: 0.40,
      subdiv: 2,
      stretch: [1.12, 0.72, 1.32],
      uvScale: 0.90,
      seed: 829,
      cleavagePlanes: 6,
      jaggedness: 0.30,
      crease: 36,
    }),
  });
  entries.push({
    name: "grass_tuft",
    mesh: buildGrassTuftMesh(771),
  });
  return toGlb(entries, { quantize: true });
}

/**
 * Evaluates the sculpted rocky highland knoll height at `(x, z)` rising 4.7 m
 * from the moorland floor (`TERRAIN_BASE_Y = -1.8 m`) up to a wide, gently
 * graded keep plateau (`r <= 8.5 m`) with realistic micro-displacement bumps
 * so tumbling rubble piles up naturally instead of skating off a smooth dome.
 */
function hillKnollHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const rise = HILL_TOP_Y - TERRAIN_BASE_Y;
  const crown = 1 - smoothstep(8.0, 29.0, r);
  const slopeBand = smoothstep(6.2, 12.0, r) * (1 - smoothstep(22.0, 29.0, r));
  const undulation =
    (valueNoise3(x * 0.085 + 3.1, 0.4, z * 0.085 + 7.4, 411) - 0.5) * 1.45 +
    (valueNoise3(x * 0.22 + 11.7, 0.8, z * 0.22 + 2.9, 719) - 0.5) * 0.55 +
    (valueNoise3(x * 0.55 + 19.3, 1.2, z * 0.55 + 6.1, 937) - 0.5) * 0.20;
  // Subtle rocky micro-relief even on the apron outside the plinth (`r > 5.0 m`)
  const apronBump =
    smoothstep(4.8, 7.2, r) *
    (1 - smoothstep(24.0, 29.0, r)) *
    (valueNoise3(x * 0.42 + 4.5, 0.3, z * 0.42 + 8.2, 607) - 0.5) *
    0.26;
  return TERRAIN_BASE_Y + Math.max(0, crown * rise + slopeBand * undulation + apronBump);
}

/**
 * Builds the displaced hilltop knoll mesh (`collider: "mesh"`) with metric
 * world-space UVs matching `hillside_terrain`.
 */
function buildHillKnollGlb(): string {
  const span = 64;
  const seg = 56;
  const stride = seg + 1;
  const vCount = stride * stride;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);

  const half = span / 2;
  const eps = 0.28;
  for (let r = 0; r <= seg; r++) {
    const z = -half + (r / seg) * span;
    for (let c = 0; c <= seg; c++) {
      const x = -half + (c / seg) * span;
      const idx = r * stride + c;
      const edgeDrop = smoothstep(28.0, 32.0, Math.hypot(x, z)) * 0.16;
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

/**
 * Builds an organic undulating ground patch blanket (for blending a second and
 * third NB3 PBR ground map — lush mossy turf patches and rocky granite scree
 * aprons — seamlessly over the hillside terrain without visible grid seams).
 */
function buildGroundPatchGlb(opts: {
  name: string;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  lift: number;
  uvScale: number;
  seed: number;
  seg?: number;
}): string {
  const seg = opts.seg ?? 24;
  const stride = seg + 1;
  const vCount = stride * stride;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);

  const eps = 0.25;
  const evalY = (wx: number, wz: number) => {
    const dx = (wx - opts.cx) / opts.rx;
    const dz = (wz - opts.cz) / opts.rz;
    const warp = (valueNoise3(wx * 0.14 + 3.2, 0.5, wz * 0.14 + 8.7, opts.seed) - 0.5) * 0.55;
    const dist = Math.hypot(dx, dz) + warp;
    const mask = 1 - smoothstep(0.18, 1.0, dist);
    const bump = (valueNoise3(wx * 0.45, 0.2, wz * 0.45, opts.seed + 19) - 0.5) * 0.08;
    // Skirt feathers cleanly below the base terrain at edges so no hard border lip ever shows.
    const offset = mask * (opts.lift + bump) - (1 - mask) * 0.16;
    return hillKnollHeight(wx, wz) + offset;
  };

  for (let r = 0; r <= seg; r++) {
    const vz = -1 + (r / seg) * 2;
    for (let c = 0; c <= seg; c++) {
      const vx = -1 + (c / seg) * 2;
      const wx = opts.cx + vx * opts.rx * 1.15;
      const wz = opts.cz + vz * opts.rz * 1.15;
      const idx = r * stride + c;
      const y = evalY(wx, wz);
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = wz;

      const hx = evalY(wx + eps, wz) - evalY(wx - eps, wz);
      const hz = evalY(wx, wz + eps) - evalY(wx, wz - eps);
      const nx = -hx;
      const ny = 2 * eps;
      const nz = -hz;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      normals[idx * 3] = nx / nLen;
      normals[idx * 3 + 1] = ny / nLen;
      normals[idx * 3 + 2] = nz / nLen;

      uvs[idx * 2] = wx * opts.uvScale;
      uvs[idx * 2 + 1] = wz * opts.uvScale;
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

  return glbDataUri(toGlb([{ name: opts.name, mesh: { positions, normals, uvs, indices } }], { quantize: true }));
}

interface Segment1D {
  center: number;
  length: number;
}

/**
 * Splits a wall span into authentic running-bond ashlar stones with varied
 * natural lengths (`0.46 m – 0.78 m`) and explicit mortar gaps (`jointGap`),
 * cleanly framing recessed arrow slits on slit courses.
 */
function buildVariedAshlarRun(
  xStart: number,
  xEnd: number,
  jointGap: number,
  courseOffset: number,
  rand: () => number,
): Segment1D[] {
  const span = xEnd - xStart;
  if (span <= 0.30) return [];
  const targetLen = 0.54;
  const approxCount = Math.max(1, Math.round((span + jointGap) / (targetLen + jointGap)));
  if (approxCount === 1) {
    return [{ center: (xStart + xEnd) * 0.5, length: span }];
  }

  // Wide varied quarry stone proportions (~0.28..0.88 m) with running-bond staggered quoins.
  const weights: number[] = [];
  for (let i = 0; i < approxCount; i++) {
    let w = 0.50 + rand() * 1.15;
    if (courseOffset > 0 && (i === 0 || i === approxCount - 1)) {
      w = 0.52 + rand() * 0.28;
    }
    weights.push(w);
  }
  const sumW = weights.reduce((a, b) => a + b, 0);
  const avail = span - jointGap * (approxCount - 1);
  const out: Segment1D[] = [];
  let cursor = xStart;
  for (let i = 0; i < approxCount; i++) {
    const len = (weights[i]! / sumW) * avail;
    out.push({ center: cursor + len * 0.5, length: len });
    cursor += len + jointGap;
  }
  return out;
}

function buildWallSegments(
  halfSpan: number,
  jointGap: number,
  slitWidth: number,
  courseOffset: number,
  rand: () => number,
  lintelWidth = 0,
): Segment1D[] {
  if (slitWidth > 0) {
    const left = buildVariedAshlarRun(-halfSpan, -slitWidth * 0.5, jointGap, courseOffset, rand);
    const right = buildVariedAshlarRun(slitWidth * 0.5, halfSpan, jointGap, courseOffset, rand);
    return [...left, ...right];
  }
  if (lintelWidth > 0) {
    // True solid lintel stone spanning centered over the arrow slit below so nothing drops through.
    const halfL = lintelWidth * 0.5;
    const left = buildVariedAshlarRun(-halfSpan, -halfL - jointGap, jointGap, courseOffset, rand);
    const right = buildVariedAshlarRun(halfL + jointGap, halfSpan, jointGap, courseOffset, rand);
    return [...left, { center: 0, length: lintelWidth }, ...right];
  }
  return buildVariedAshlarRun(-halfSpan, halfSpan, jointGap, courseOffset, rand);
}

/**
 * Picks from the 24 irregular rough-hewn quarry-stone archetypes:
 * 6 short (`stone_s0..5`), 6 medium (`stone_m0..5`), 6 long (`stone_l0..5`),
 * plus 6 heavily fractured fieldstones (`rubble_0..5`) for inner-core backing.
 */
function pickArchetype(len: number, isInner: boolean, rand: () => number): AshlarArchetype {
  if (isInner) {
    return ASHLAR_ARCHETYPES[18 + Math.floor(rand() * 6)]!;
  }
  const bucket = len < 0.46 ? 0 : len < 0.62 ? 6 : 12;
  return ASHLAR_ARCHETYPES[bucket + Math.floor(rand() * 6)]!;
}

/**
 * Computes a realistic per-block weathered stone tint (`node.color`) combining:
 * - Heavy dark damp moss & soil grime along the base courses
 * - Coherent vertical rainwater weathering streaks below the battlements & slits
 * - Subtle quarried mineral hue shifts (cool highland grey, taupe-buff, lichen-olive)
 *   without cartoonish high-contrast checkerboarding.
 */
function computeStoneColor(
  pos: Vec3,
  course: number,
  totalCourses: number,
  isInner: boolean,
  rand: () => number,
): Color {
  const hFrac = clamp01(course / Math.max(1, totalCourses - 1));
  // Natural Scottish medieval grey-taupe weathered limestone palette (avoids cardboard beige)
  const dampBase: [number, number, number] = [0.34, 0.33, 0.27];
  const coolGrey: [number, number, number] = [0.56, 0.54, 0.50];
  const warmTaupe: [number, number, number] = [0.64, 0.60, 0.52];
  const weatheredPale: [number, number, number] = [0.68, 0.65, 0.58];

  // Smooth per-block mineral tint between cool grey and warm weathered taupe
  const mineral = rand();
  let rgb = mixRgb(coolGrey, warmTaupe, mineral * 0.72);
  // Subtle upper weathering lift toward pale sun-dried limestone
  rgb = mixRgb(rgb, weatheredPale, smoothstep(0.68, 1.0, hFrac) * 0.42);
  // Heavy damp dark grime & moss splash at the bottom 5-6 courses
  const baseGrime = (1 - smoothstep(0.0, 0.26, hFrac)) * (0.68 + rand() * 0.28);
  rgb = mixRgb(rgb, dampBase, baseGrime * 0.80);

  // Coherent vertical rainwater dirt streaks running down the walls
  const streakNoise = valueNoise3(pos[0] * 0.55 + 4.1, pos[1] * 0.14 + 1.3, pos[2] * 0.55 + 7.9, 883);
  const streakDark = smoothstep(0.56, 0.88, streakNoise) * 0.24;
  // Subtle block-to-block brightness & olive-lichen variance
  const valJitter = (rand() - 0.5) * 0.12;
  const lichen = rand() < 0.16 ? 0.045 : 0;

  let r = rgb[0] * (1 - streakDark) + valJitter - lichen * 0.4;
  let g = rgb[1] * (1 - streakDark) + valJitter + lichen * 0.35;
  let b = rgb[2] * (1 - streakDark) + valJitter - lichen * 0.55;

  if (isInner) {
    // Inner masonry backing is darker damp lime-mortar rubble tone
    r *= 0.74;
    g *= 0.73;
    b *= 0.71;
  }
  return rgbHex(r, g, b);
}

/**
 * Generates smooth cinematic camera keyframes:
 * - Act 1 (0.0 -> 1.85 s): Slow majestic hero arc-dolly across the intact keep
 * - Act 2 (2.02 -> 2.85 s): Crisp damped ground-shock impact shake right on strike
 * - Act 3 (2.85 -> 11.0 s): Graceful push-in & arc finishing wide enough (~26.5 m)
 *   that the collapsed talus mound, partly-buried boulder, hilltop outcrops, and
 *   grassy horizon all stay cleanly framed for honest 1:1 scale readability.
 */
function buildCameraTracks(): { posKeys: ReturnType<typeof key<Vec3>>[]; lookKeys: ReturnType<typeof key<Vec3>>[] } {
  const basePos = (t: number): Vec3 => {
    if (t <= 1.85) {
      const k = smoothstep(0.0, 1.85, t);
      return [
        19.6 - 2.2 * k,
        8.6 + 0.4 * k,
        26.8 - 2.2 * k,
      ];
    }
    if (t <= 5.2) {
      const k = smoothstep(1.85, 5.2, t);
      return [
        17.4 - 0.8 * k,
        9.0 - 0.4 * k,
        24.6 - 3.4 * k,
      ];
    }
    const k = smoothstep(5.2, DURATION, t);
    return [
      16.6 + 3.2 * k,
      8.6 - 0.2 * k,
      21.2 - 1.6 * k,
    ];
  };

  const baseLook = (t: number): Vec3 => {
    if (t <= 1.85) {
      const k = smoothstep(0.0, 1.85, t);
      return [
        -0.1 - 0.5 * k,
        8.6 + 0.8 * k,
        0.0 + 0.1 * k,
      ];
    }
    if (t <= 5.2) {
      const k = smoothstep(1.85, 5.2, t);
      return [
        -0.6 + 1.4 * k,
        9.4 - 3.4 * k,
        0.1 - 0.3 * k,
      ];
    }
    const k = smoothstep(5.2, DURATION, t);
    return [
      0.8 + 0.8 * k,
      6.0 - 1.0 * k,
      -0.2 - 0.2 * k,
    ];
  };

  // Damped seismic camera shockwave starting right at impact (t ~ 1.96 s)
  const impactT = 1.96;
  const shakeOffset = (t: number, amp: number): Vec3 => {
    const dt = t - impactT;
    if (dt <= 0 || dt > 0.85) return [0, 0, 0];
    const env = Math.exp(-dt * 5.2) * Math.sin(Math.min(1, dt / 0.04) * Math.PI * 0.5);
    return [
      Math.sin(dt * 44.0) * amp * 0.70 * env,
      Math.cos(dt * 58.0) * amp * 1.00 * env,
      Math.sin(dt * 37.0 + 1.2) * amp * 0.45 * env,
    ];
  };

  const times: number[] = [
    0.0, 0.6, 1.25, 1.85, 1.96,
    // Dense crisp keys across the 0.8 s impact shockwave
    2.04, 2.10, 2.17, 2.25, 2.34, 2.44, 2.57, 2.74, 2.99,
    // Smooth sweeping push-in through collapse & rubble settle
    3.6, 4.4, 5.2, 6.4, 7.8, 9.4, DURATION,
  ];

  const posKeys = times.map((t) => {
    const b = basePos(t);
    const s = shakeOffset(t, 0.28);
    return key(t, [+(b[0] + s[0]).toFixed(3), +(b[1] + s[1]).toFixed(3), +(b[2] + s[2]).toFixed(3)] as Vec3);
  });

  const lookKeys = times.map((t) => {
    const b = baseLook(t);
    const s = shakeOffset(t, 0.16);
    return key(t, [+(b[0] + s[0]).toFixed(3), +(b[1] + s[1]).toFixed(3), +(b[2] + s[2]).toFixed(3)] as Vec3);
  });

  return { posKeys, lookKeys };
}

export function buildScene(assetsBase: string = ASSETS): Scene {
  const rand = mulberry32(25019);
  const sharedGlb = `${assetsBase}/tower_meshes.glb`;

  // Textures: 5 Nano Banana 3 PBR packs (2 ground/rock + 3 stone/granite) + 360 golden-hour sky panorama.
  const textures: Record<string, Texture> = {
    sky_pano: { src: `${assetsBase}/sky_golden_pano.jpg`, size: 2048 },
    hillside_albedo: { src: `${assetsBase}/hillside_ground_albedo.webp`, size: 1024 },
    hillside_normal: { src: `${assetsBase}/hillside_ground_normal.webp`, size: 1024 },
    hillside_orm: { src: `${assetsBase}/hillside_ground_orm.webp`, size: 1024 },
    rock_weathered_albedo: { src: `${assetsBase}/rock_weathered_albedo.webp`, size: 1024 },
    rock_weathered_normal: { src: `${assetsBase}/rock_weathered_normal.webp`, size: 1024 },
    rock_weathered_orm: { src: `${assetsBase}/rock_weathered_orm.webp`, size: 1024 },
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

  // GPU texture-slot budget: 53 / 64 slots.
  // 1 (sky) + 3*4 (ground layers) + 4 (boulder) + 4 (bedrock) + 4 (plinth) + 7*4 (stone variants) = 53.
  const materials: Record<string, Material> = {
    sky_pano: {
      color: "#ffffff",
      map: { texture: "sky_pano" },
      unlit: true,
      double_sided: true,
      // Transparent pass keeps the distant sky sphere out of the f16 G-buffer so GTAO never bands on clouds.
      opacity: 0.999,
    },
    hillside_ground: {
      color: "#777c52",
      map: { texture: "hillside_albedo", repeat: [22, 22] },
      normal_map: { texture: "hillside_normal", repeat: [22, 22] },
      metallic_roughness_map: { texture: "hillside_orm", repeat: [22, 22] },
      occlusion_map: { texture: "hillside_orm", repeat: [22, 22] },
      normal_scale: 2.35,
      roughness: 0.98,
      metalness: 0,
      specular: 0.16,
      surface: {
        pattern: "noise",
        color: "#4a4028",
        scale: 26,
        contrast: 0.62,
        bump: 0.55,
        roughness_variation: 0.36,
        seed: 41,
      },
    },
    knoll_ground: {
      color: "#737a4e",
      map: { texture: "hillside_albedo", repeat: [28, 28] },
      normal_map: { texture: "hillside_normal", repeat: [28, 28] },
      metallic_roughness_map: { texture: "hillside_orm", repeat: [28, 28] },
      occlusion_map: { texture: "hillside_orm", repeat: [28, 28] },
      normal_scale: 2.55,
      roughness: 0.98,
      metalness: 0,
      specular: 0.16,
      surface: {
        pattern: "noise",
        color: "#3b321e",
        scale: 8.5,
        contrast: 0.66,
        bump: 0.68,
        roughness_variation: 0.38,
        seed: 73,
      },
    },
    scree_ground: {
      color: "#6b665c",
      map: { texture: "rock_weathered_albedo" },
      normal_map: { texture: "rock_weathered_normal" },
      metallic_roughness_map: { texture: "rock_weathered_orm" },
      occlusion_map: { texture: "rock_weathered_orm" },
      normal_scale: 2.6,
      roughness: 0.98,
      metalness: 0,
      specular: 0.22,
      surface: {
        pattern: "gravel",
        color: "#3f392e",
        scale: 0.72,
        contrast: 0.58,
        bump: 0.85,
        roughness_variation: 0.35,
        seed: 211,
      },
    },
    bedrock_rock: {
      color: "#7f7c74",
      map: { texture: "rock_weathered_albedo" },
      normal_map: { texture: "rock_weathered_normal" },
      metallic_roughness_map: { texture: "rock_weathered_orm" },
      occlusion_map: { texture: "rock_weathered_orm" },
      normal_scale: 2.55,
      roughness: 0.96,
      metalness: 0,
      specular: 0.24,
    },
    boulder_granite: {
      color: "#a8a397",
      map: { texture: "boulder_albedo" },
      normal_map: { texture: "boulder_normal" },
      metallic_roughness_map: { texture: "boulder_orm" },
      occlusion_map: { texture: "boulder_orm" },
      normal_scale: 2.45,
      roughness: 0.95,
      metalness: 0,
      specular: 0.28,
    },
    plinth_aged: {
      color: "#666256",
      map: { texture: "ashlar_aged_albedo", repeat: [4.2, 0.55] },
      normal_map: { texture: "ashlar_aged_normal", repeat: [4.2, 0.55] },
      metallic_roughness_map: { texture: "ashlar_aged_orm", repeat: [4.2, 0.55] },
      occlusion_map: { texture: "ashlar_aged_orm", repeat: [4.2, 0.55] },
      normal_scale: 2.4,
      roughness: 0.98,
      metalness: 0,
      specular: 0.20,
    },
    grass_tuft: {
      color: "#ffffff",
      roughness: 0.98,
      metalness: 0,
      specular: 0.05,
      double_sided: true,
    },
    interior_dark: {
      color: "#1a1814",
      roughness: 0.99,
      metalness: 0,
      specular: 0.06,
    },
  };

  // 7 distinct high-relief PBR stone materials mixing dressed limestone (`ashlar_stone_*`)
  // and weathered cracked highland stone (`rock_weathered_*`); every placed block gets its
  // own per-node `color` for base grime, rainwater streaks, and natural mineral hue shifts.
  const stoneMatDefs: {
    id: string;
    pack: "ashlar_stone" | "rock_weathered";
    offset: [number, number];
    rot: number;
    normalScale: number;
    roughness: number;
    surfSeed: number;
  }[] = [
    { id: "stone_a0", pack: "ashlar_stone", offset: [0.07, 0.11], rot: 0, normalScale: 2.55, roughness: 0.95, surfSeed: 11 },
    { id: "stone_a1", pack: "ashlar_stone", offset: [0.43, 0.37], rot: 180, normalScale: 2.65, roughness: 0.96, surfSeed: 17 },
    { id: "stone_a2", pack: "ashlar_stone", offset: [0.71, 0.63], rot: 0, normalScale: 2.50, roughness: 0.94, surfSeed: 23 },
    { id: "stone_a3", pack: "ashlar_stone", offset: [0.22, 0.79], rot: 180, normalScale: 2.70, roughness: 0.97, surfSeed: 29 },
    { id: "stone_r0", pack: "rock_weathered", offset: [0.13, 0.27], rot: 0, normalScale: 2.85, roughness: 0.97, surfSeed: 37 },
    { id: "stone_r1", pack: "rock_weathered", offset: [0.58, 0.49], rot: 180, normalScale: 2.95, roughness: 0.98, surfSeed: 43 },
    { id: "stone_r2", pack: "rock_weathered", offset: [0.84, 0.16], rot: 90, normalScale: 2.75, roughness: 0.96, surfSeed: 53 },
  ];
  for (const s of stoneMatDefs) {
    const tex = { offset: s.offset, rotation: s.rot };
    materials[s.id] = {
      color: "#ffffff",
      map: { texture: `${s.pack}_albedo`, ...tex },
      normal_map: { texture: `${s.pack}_normal`, ...tex },
      metallic_roughness_map: { texture: `${s.pack}_orm`, ...tex },
      occlusion_map: { texture: `${s.pack}_orm`, ...tex },
      normal_scale: s.normalScale,
      roughness: s.roughness,
      metalness: 0,
      specular: 0.24,
      surface: {
        pattern: "noise",
        color: "#3d3931",
        scale: 0.48,
        contrast: 0.42,
        bump: 0.42,
        roughness_variation: 0.28,
        seed: s.surfSeed,
      },
    };
  }

  const pickStoneMat = (course: number, isInner: boolean): string => {
    if (isInner) return stoneMatDefs[4 + Math.floor(rand() * 3)]!.id;
    // Lower courses & occasional weathered blocks mix rougher lichen-cracked granite-limestone
    const roughChance = course < 5 ? 0.58 : 0.36;
    if (rand() < roughChance) return stoneMatDefs[4 + Math.floor(rand() * 3)]!.id;
    return stoneMatDefs[Math.floor(rand() * 4)]!.id;
  };

  const nodes: Record<string, Node> = {};

  // 1. Golden-hour 360 highland sky panorama sphere aligned with low raking key sun.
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

  // 2. Multi-map Highland ground: rolling moorland (`collider: "mesh"`), displaced hilltop
  // knoll (`collider: "mesh"`), plus overlapping mossy turf & rocky scree blankets mixing
  // 3 distinct NB3 ground PBR packs with world-space 3D macro fBm variation.
  nodes.hillside_terrain = {
    transform: { position: [0, TERRAIN_BASE_Y, 0] },
    mesh: {
      geometry: {
        terrain: {
          size: [TERRAIN_SIZE, TERRAIN_SIZE],
          resolution: 96,
          height: 11.2,
          scale: TERRAIN_SCALE,
          octaves: 5,
          flat: { center: [0, 0], radius: 28, falloff: 36 },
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
      friction: 0.90,
      bounce: 0.03,
    },
  };

  nodes.hill_knoll = {
    mesh: {
      geometry: { model: { src: buildHillKnollGlb() } },
      material: "knoll_ground",
      cast_shadows: false,
      receive_shadows: true,
    },
    body: {
      type: "static",
      collider: "mesh",
      friction: 0.90,
      bounce: 0.03,
    },
  };

  // Rocky granite scree & exposed bedrock aprons (NB3 `rock_weathered` PBR maps)
  const screePatches = [
    { id: "scree_plinth", cx: 0.8, cz: 0.6, rx: 9.2, rz: 8.6, lift: 0.06, uvScale: 0.28, seed: 401 },
    { id: "scree_se", cx: 9.8, cz: 7.2, rx: 5.8, rz: 4.8, lift: 0.08, uvScale: 0.30, seed: 402 },
    { id: "scree_w", cx: -10.5, cz: -2.0, rx: 6.4, rz: 5.2, lift: 0.08, uvScale: 0.28, seed: 403 },
  ];
  for (const p of screePatches) {
    nodes[p.id] = {
      mesh: {
        geometry: { model: { src: buildGroundPatchGlb({ name: p.id, ...p }) } },
        material: "scree_ground",
        cast_shadows: false,
        receive_shadows: true,
      },
    };
  }

  // 3. Fractured highland granite bedrock outcrops (`collider: "mesh"`) embedded around the knoll.
  const outcrops: {
    id: string;
    x: number;
    z: number;
    radius: number;
    stretch: Vec3;
    rotY: number;
    sink: number;
    seed: number;
  }[] = [
    { id: "outcrop_se", x: 9.8, z: 7.2, radius: 1.75, stretch: [1.38, 0.56, 1.06], rotY: 28, sink: 0.52, seed: 501 },
    { id: "outcrop_sw", x: -9.4, z: 9.0, radius: 1.55, stretch: [1.26, 0.54, 1.12], rotY: -41, sink: 0.48, seed: 502 },
    { id: "outcrop_ne", x: 11.4, z: -4.2, radius: 2.05, stretch: [1.44, 0.62, 0.98], rotY: 74, sink: 0.54, seed: 503 },
    { id: "outcrop_w", x: -11.6, z: -2.8, radius: 1.75, stretch: [1.30, 0.58, 1.14], rotY: 116, sink: 0.48, seed: 504 },
    { id: "outcrop_fg", x: 5.2, z: 13.8, radius: 1.45, stretch: [1.46, 0.48, 0.96], rotY: -18, sink: 0.44, seed: 505 },
    { id: "outcrop_far_w", x: -18.5, z: 4.5, radius: 2.05, stretch: [1.55, 0.54, 1.10], rotY: 52, sink: 0.52, seed: 506 },
    { id: "outcrop_far_nw", x: -15.8, z: -13.5, radius: 2.25, stretch: [1.38, 0.60, 1.18], rotY: -68, sink: 0.54, seed: 507 },
    { id: "outcrop_far_e", x: 17.5, z: -11.5, radius: 2.05, stretch: [1.46, 0.56, 1.04], rotY: 142, sink: 0.52, seed: 508 },
    { id: "outcrop_far_se", x: 15.2, z: 13.6, radius: 1.65, stretch: [1.42, 0.50, 1.08], rotY: -105, sink: 0.48, seed: 509 },
  ];
  for (const o of outcrops) {
    const gy = hillKnollHeight(o.x, o.z);
    nodes[o.id] = {
      transform: {
        position: [o.x, gy + o.radius * o.stretch[1] * (1 - o.sink) - 0.16, o.z],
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
              uvScale: 0.52,
              seed: o.seed,
              cleavagePlanes: 8,
              jaggedness: 0.25,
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
        friction: 0.90,
        bounce: 0.04,
      },
    };
  }

  // 3b. Instanced scattered granite scree rocks & cobbles (320 copies in 2 draw calls)
  const screeLists: [Instance[], Instance[]] = [[], []];
  const rockRand = mulberry32(99103);
  for (let i = 0; i < 320; i++) {
    const ang = rockRand() * Math.PI * 2;
    const dist = 5.4 + Math.pow(rockRand(), 0.72) * 23.0;
    const x = Math.cos(ang) * dist;
    const z = Math.sin(ang) * dist;
    if (Math.abs(x) < 4.9 && Math.abs(z) < 4.9) continue;
    // Cluster loosely near outcrops and scree beds using 3D noise
    const cluster = valueNoise3(x * 0.22 + 3.0, 0.5, z * 0.22 + 6.0, 613);
    if (cluster < 0.30 && rockRand() < 0.65) continue;
    const gy = hillKnollHeight(x, z);
    const s = 0.28 + Math.pow(rockRand(), 1.6) * 1.35;
    const sy = s * (0.55 + rockRand() * 0.55);
    const shade = 0.62 + rockRand() * 0.34;
    const bucket = i % 2;
    screeLists[bucket]!.push({
      position: [+x.toFixed(2), +(gy + sy * 0.14 - 0.04).toFixed(2), +z.toFixed(2)],
      rotation: [
        Math.round((rockRand() - 0.5) * 24),
        Math.round(rockRand() * 360),
        Math.round((rockRand() - 0.5) * 24),
      ],
      scale: [+s.toFixed(2), +sy.toFixed(2), +(s * (0.82 + rockRand() * 0.36)).toFixed(2)],
      color: rgbHex(shade * 0.96, shade * 0.94, shade * 0.90),
    });
  }
  for (let k = 0; k < 2; k++) {
    nodes[`scree_rocks_${k}`] = {
      mesh: {
        geometry: { model: { src: sharedGlb, mesh: `scree_${k}` } },
        material: "bedrock_rock",
        cast_shadows: true,
        receive_shadows: true,
        instances: { list: screeLists[k]! },
      },
    };
  }

  // 3c. Instanced 3D highland grass & dry sedge tufts (~2,600 fine clumps in 1 draw call)
  const grassInstances: Instance[] = [];
  const gRand = mulberry32(44171);
  const darkMoss: [number, number, number] = [0.20, 0.22, 0.11];
  const oliveSedge: [number, number, number] = [0.31, 0.31, 0.16];
  const dryHeather: [number, number, number] = [0.44, 0.37, 0.20];
  for (let i = 0; i < 3200; i++) {
    const ang = gRand() * Math.PI * 2;
    const dist = 4.55 + Math.pow(gRand(), 0.78) * 24.0;
    const x = Math.cos(ang) * dist;
    const z = Math.sin(ang) * dist;
    if (Math.abs(x) < 4.52 && Math.abs(z) < 4.52) continue;
    // Patchy natural clumping — leave occasional bare stony spots
    const patch = valueNoise3(x * 0.28 + 1.5, 0.3, z * 0.28 + 9.1, 727);
    if (patch < 0.32) continue;
    const gy = hillKnollHeight(x, z);
    const sc = 0.70 + gRand() * 0.90;
    const dryMix = valueNoise3(x * 0.16 + 7.2, 0.2, z * 0.16 + 3.4, 809);
    const c1 = mixRgb(darkMoss, oliveSedge, gRand());
    const rgb = mixRgb(c1, dryHeather, smoothstep(0.32, 0.84, dryMix) * 0.78);
    grassInstances.push({
      position: [+x.toFixed(2), +(gy - 0.03).toFixed(2), +z.toFixed(2)],
      rotation: [
        Math.round((gRand() - 0.5) * 14),
        Math.round(gRand() * 360),
        Math.round((gRand() - 0.5) * 14),
      ],
      scale: [+sc.toFixed(2), +(sc * (0.76 + gRand() * 0.48)).toFixed(2), +sc.toFixed(2)],
      color: rgbHex(rgb[0], rgb[1], rgb[2]),
    });
  }
  nodes.highland_grass_tufts = {
    mesh: {
      geometry: { model: { src: sharedGlb, mesh: "grass_tuft" } },
      material: "grass_tuft",
      cast_shadows: true,
      receive_shadows: true,
      instances: { list: grassInstances },
    },
  };

  // 4. Heavy weathered mossy static foundation plinth seated deeply into the rocky hilltop.
  nodes.keep_plinth_lower = {
    transform: { position: [0, 2.85, 0] },
    mesh: {
      geometry: { box: { size: [9.4, 1.30, 9.4] } },
      material: "plinth_aged",
      cast_shadows: true,
      receive_shadows: true,
    },
    body: { type: "static", friction: 0.92, bounce: 0.0 },
  };
  nodes.keep_plinth_upper = {
    transform: { position: [0, 3.675, 0] },
    mesh: {
      geometry: { box: { size: [8.4, 0.35, 8.4] } },
      material: "plinth_aged",
      cast_shadows: true,
      receive_shadows: true,
    },
    body: { type: "static", friction: 0.92, bounce: 0.0 },
  };
  nodes.keep_interior_floor = {
    transform: { position: [0, 3.86, 0] },
    mesh: {
      geometry: { box: { size: [4.6, 0.04, 4.6] } },
      material: "interior_dark",
      cast_shadows: false,
      receive_shadows: true,
    },
  };

  // 5. Medieval border peel keep (~1,900 individual rough-hewn quarry-stone blocks).
  // Real ashlar proportions (~0.38–0.72 m × 0.28 m × 0.38 m) on the dressed outer shell
  // plus irregular fractured quarry fieldstones backing the lower 14 courses (matching real
  // tapered peel-tower wall thickness so total solid stone volume is ~102 m³, yielding a
  // physically plausible collapsed talus heap that never dwarfs the intact tower).
  const OUTER = 6.20;
  const HALF_OUT = OUTER * 0.5; // 3.10 m
  const T_OUT = 0.38;
  const WYTHE_GAP = 0.020;
  const T_IN = 0.28;
  const OUT_MID = HALF_OUT - T_OUT * 0.5; // 2.91 m
  const OUT_IN = HALF_OUT - T_OUT; // 2.72 m
  const IN_OUT = OUT_IN - WYTHE_GAP; // 2.70 m
  const IN_MID = IN_OUT - T_IN * 0.5; // 2.56 m
  const IN_IN = IN_OUT - T_IN; // 2.42 m

  const COURSE_H = 0.28;
  const SHAFT_COURSES = 32; // 32 * 0.28 = 8.96 m shaft (y = 3.85 .. 12.81 m)
  const INNER_CORE_COURSES = 14; // Thick base walls taper to single dressed wall above mid-storey
  const JOINT_GAP = 0.016; // Visible mortar joint between rough-hewn stones
  const TOTAL_COURSES = SHAFT_COURSES + 5;

  let blockCount = 0;

  /**
   * Places one individual rough-hewn/chipped quarry stone (`model` visual
   * scaled strictly <= 1.00× of its exact `Box` rigid-body collider so rendered
   * rubble volume never inflates beyond true stone volume) at 2,400 kg/m³.
   */
  const addAshlarBlock = (opts: {
    id: string;
    pos: Vec3;
    size: Vec3; // [sizeX, sizeY, sizeZ] in world axes
    alongZ: boolean;
    course: number;
    isInner?: boolean;
    massScale?: number;
  }) => {
    const { id, pos, size, alongZ, course, isInner = false, massScale = 1 } = opts;
    const len = alongZ ? size[2] : size[0];
    const depth = alongZ ? size[0] : size[2];
    const h = size[1];
    const arch = pickArchetype(len, isInner, rand);

    // Strictly inward-only hand-cut variance (never inflates visual mesh beyond collider)
    const lenJitter = 0.965 + rand() * 0.035;
    const depthJitter = 0.925 + rand() * 0.075;
    const hJitter = 0.955 + rand() * 0.045;

    // Archetype local X is block length, Y is height, Z is depth.
    // Randomly flip 180 deg around Y or X so every adjacent block exposes a unique chipped face.
    const flipY = rand() < 0.5 ? 180 : 0;
    const flipX = rand() < 0.5 ? 180 : 0;
    const rotY = (alongZ ? 90 : 0) + flipY;

    const sx = (len * lenJitter) / arch.size[0];
    const sy = (h * hJitter) / arch.size[1];
    const sz = (depth * depthJitter) / arch.size[2];

    // Exact world-matched box collider: colLocal * transform.scale === [len, h, depth]
    const colLocal: Vec3 = [
      +(len / sx).toFixed(4),
      +(h / sy).toFixed(4),
      +(depth / sz).toFixed(4),
    ];

    const vol = len * h * depth;
    const mass = +(Math.max(35, vol * STONE_DENSITY * massScale)).toFixed(1);

    nodes[id] = {
      transform: {
        position: [+pos[0].toFixed(4), +pos[1].toFixed(4), +pos[2].toFixed(4)],
        rotation: [flipX, rotY, 0],
        scale: [+sx.toFixed(4), +sy.toFixed(4), +sz.toFixed(4)],
      },
      color: computeStoneColor(pos, course, TOTAL_COURSES, isInner, rand),
      mesh: {
        geometry: { model: { src: sharedGlb, mesh: arch.name } },
        material: pickStoneMat(course, isInner),
        cast_shadows: true,
        receive_shadows: true,
      },
      body: {
        type: "dynamic",
        shape: { box: { size: colLocal } },
        mass,
        friction: 0.84,
        bounce: 0.04,
        // Releases into live rigid-body simulation 0.10 s before impact so the
        // 37-course ashlar stack stays dead-level during the Act 1 hero arc.
        start: 1.88,
      },
    };
    blockCount++;
  };

  // 5a. Hollow running-bond keep shaft with two tiers of narrow Norman arrow slits
  // (bridged by true solid lintel stones) and a subtle projecting corbel stringcourse.
  const isArrowSlitCourse = (c: number) => (c >= 9 && c <= 12) || (c >= 21 && c <= 24);
  const isLintelCourse = (c: number) => c === 13 || c === 25;

  for (let c = 0; c < SHAFT_COURSES; c++) {
    const y = PLINTH_TOP_Y + (c + 0.5) * COURSE_H;
    const slitW = isArrowSlitCourse(c) ? 0.34 : 0;
    const outLintelW = isLintelCourse(c) ? 0.84 : 0;
    const inLintelW = isLintelCourse(c) ? 0.90 : 0;
    const nsFull = c % 2 === 0;
    const isCorbel = c === SHAFT_COURSES - 1;
    const tOutHere = isCorbel ? T_OUT + 0.07 : T_OUT;
    const outMidHere = isCorbel ? OUT_MID + 0.035 : OUT_MID;
    const halfOutHere = outMidHere + tOutHere * 0.5;
    const outInHere = outMidHere - tOutHere * 0.5;

    // Outer dressed ashlar wythe
    const nsHalf = nsFull ? halfOutHere : outInHere - JOINT_GAP;
    const nsSegs = buildWallSegments(nsHalf, JOINT_GAP, slitW, c % 2, rand, outLintelW);
    for (const [side, zSign] of [
      ["s", 1],
      ["n", -1],
    ] as const) {
      nsSegs.forEach((seg, idx) => {
        const bump = (rand() - 0.5) * 0.014;
        addAshlarBlock({
          id: `o_c${c}_${side}_${idx}`,
          pos: [seg.center, y, zSign * (outMidHere + bump)],
          size: [seg.length, COURSE_H, tOutHere],
          alongZ: false,
          course: c,
        });
      });
    }

    const ewHalf = nsFull ? outInHere - JOINT_GAP : halfOutHere;
    const ewSegs = buildWallSegments(ewHalf, JOINT_GAP, slitW, (c + 1) % 2, rand, outLintelW);
    for (const [side, xSign] of [
      ["e", 1],
      ["w", -1],
    ] as const) {
      ewSegs.forEach((seg, idx) => {
        const bump = (rand() - 0.5) * 0.014;
        addAshlarBlock({
          id: `o_c${c}_${side}_${idx}`,
          pos: [xSign * (outMidHere + bump), y, seg.center],
          size: [tOutHere, COURSE_H, seg.length],
          alongZ: true,
          course: c,
        });
      });
    }

    // Irregular fractured quarry fieldstone backing on lower ground storey (courses 0..13)
    if (c < INNER_CORE_COURSES) {
      const inNsFull = !nsFull;
      const inNsHalf = inNsFull ? IN_OUT : IN_IN - JOINT_GAP;
      const inNsSegs = buildWallSegments(inNsHalf, JOINT_GAP * 1.15, slitW > 0 ? 0.42 : 0, (c + 1) % 2, rand, inLintelW);
      for (const [side, zSign] of [
        ["s", 1],
        ["n", -1],
      ] as const) {
        inNsSegs.forEach((seg, idx) => {
          addAshlarBlock({
            id: `i_c${c}_${side}_${idx}`,
            pos: [seg.center, y, zSign * IN_MID],
            size: [seg.length, COURSE_H, T_IN],
            alongZ: false,
            course: c,
            isInner: true,
          });
        });
      }

      const inEwHalf = inNsFull ? IN_IN - JOINT_GAP : IN_OUT;
      const inEwSegs = buildWallSegments(inEwHalf, JOINT_GAP * 1.15, slitW > 0 ? 0.42 : 0, c % 2, rand, inLintelW);
      for (const [side, xSign] of [
        ["e", 1],
        ["w", -1],
      ] as const) {
        inEwSegs.forEach((seg, idx) => {
          addAshlarBlock({
            id: `i_c${c}_${side}_${idx}`,
            pos: [xSign * IN_MID, y, seg.center],
            size: [T_IN, COURSE_H, seg.length],
            alongZ: true,
            course: c,
            isInner: true,
          });
        });
      }
    }
  }

  // 5b. Stepped wrap-around Norman corner clasping buttress piers (lower 18 courses, L-bonded ashlar).
  const BUTTRESS_COURSES = 18;
  const corners: [string, number, number][] = [
    ["se", 1, 1],
    ["sw", -1, 1],
    ["ne", 1, -1],
    ["nw", -1, -1],
  ];
  for (let c = 0; c < BUTTRESS_COURSES; c++) {
    const y = PLINTH_TOP_Y + (c + 0.5) * COURSE_H;
    const depth = c < 10 ? 0.42 : 0.30;
    const span = c < 10 ? 1.06 : 0.84;
    const bGap = 0.020;
    const zFull = c % 2 === 0;
    for (const [cname, sx, sz] of corners) {
      const outerX = HALF_OUT + bGap + depth;
      const outerZ = HALF_OUT + bGap + depth;
      if (zFull) {
        // Two running-bond stones on the Z-face arm + two on the X-face arm
        const zLen = span + depth;
        const z1 = zLen * (0.46 + rand() * 0.08);
        const z2 = zLen - z1 - JOINT_GAP;
        addAshlarBlock({
          id: `but_c${c}_${cname}_z0`,
          pos: [sx * (outerX - z1 * 0.5), y, sz * (HALF_OUT + bGap + depth * 0.5)],
          size: [z1, COURSE_H, depth],
          alongZ: false,
          course: c,
        });
        addAshlarBlock({
          id: `but_c${c}_${cname}_z1`,
          pos: [sx * (outerX - z1 - JOINT_GAP - z2 * 0.5), y, sz * (HALF_OUT + bGap + depth * 0.5)],
          size: [z2, COURSE_H, depth],
          alongZ: false,
          course: c,
        });
        const xSpan = span - JOINT_GAP;
        addAshlarBlock({
          id: `but_c${c}_${cname}_x0`,
          pos: [sx * (HALF_OUT + bGap + depth * 0.5), y, sz * (HALF_OUT - xSpan * 0.5)],
          size: [depth, COURSE_H, xSpan],
          alongZ: true,
          course: c,
        });
      } else {
        const xLen = span + depth;
        const x1 = xLen * (0.46 + rand() * 0.08);
        const x2 = xLen - x1 - JOINT_GAP;
        addAshlarBlock({
          id: `but_c${c}_${cname}_x0`,
          pos: [sx * (HALF_OUT + bGap + depth * 0.5), y, sz * (outerZ - x1 * 0.5)],
          size: [depth, COURSE_H, x1],
          alongZ: true,
          course: c,
        });
        addAshlarBlock({
          id: `but_c${c}_${cname}_x1`,
          pos: [sx * (HALF_OUT + bGap + depth * 0.5), y, sz * (outerZ - x1 - JOINT_GAP - x2 * 0.5)],
          size: [depth, COURSE_H, x2],
          alongZ: true,
          course: c,
        });
        const zSpan = span - JOINT_GAP;
        addAshlarBlock({
          id: `but_c${c}_${cname}_z0`,
          pos: [sx * (HALF_OUT - zSpan * 0.5), y, sz * (HALF_OUT + bGap + depth * 0.5)],
          size: [zSpan, COURSE_H, depth],
          alongZ: false,
          course: c,
        });
      }
    }
  }

  // 5c. Parapet breastwork (2 interlocked outer courses above corbel stringcourse).
  const PARAPET_COURSES = 2;
  const PARAPET_T = T_OUT + 0.04;
  const PARAPET_MID = HALF_OUT + 0.04 - PARAPET_T * 0.5;
  const PARAPET_OUT = HALF_OUT + 0.04;
  const PARAPET_IN = PARAPET_OUT - PARAPET_T;

  for (let p = 0; p < PARAPET_COURSES; p++) {
    const c = SHAFT_COURSES + p;
    const y = PLINTH_TOP_Y + (c + 0.5) * COURSE_H;
    const nsFull = c % 2 === 0;
    const nsSegs = buildWallSegments(nsFull ? PARAPET_OUT : PARAPET_IN - JOINT_GAP, JOINT_GAP, 0, c % 2, rand);
    for (const [side, zSign] of [
      ["s", 1],
      ["n", -1],
    ] as const) {
      nsSegs.forEach((seg, idx) => {
        addAshlarBlock({
          id: `par_c${p}_${side}_${idx}`,
          pos: [seg.center, y, zSign * PARAPET_MID],
          size: [seg.length, COURSE_H, PARAPET_T],
          alongZ: false,
          course: c,
        });
      });
    }
    const ewSegs = buildWallSegments(nsFull ? PARAPET_IN - JOINT_GAP : PARAPET_OUT, JOINT_GAP, 0, (c + 1) % 2, rand);
    for (const [side, xSign] of [
      ["e", 1],
      ["w", -1],
    ] as const) {
      ewSegs.forEach((seg, idx) => {
        addAshlarBlock({
          id: `par_c${p}_${side}_${idx}`,
          pos: [xSign * PARAPET_MID, y, seg.center],
          size: [PARAPET_T, COURSE_H, seg.length],
          alongZ: true,
          course: c,
        });
      });
    }
  }

  // 5d. Multi-stone crenellated merlons (3 stacked ashlar courses per merlon, ~11.6 m keep crown).
  const MERLON_COURSES = 3;
  const MERLON_T = PARAPET_T;
  const MERLON_W = 0.96;
  const midOffsets = [-1.06, 1.06];

  for (let mc = 0; mc < MERLON_COURSES; mc++) {
    const c = SHAFT_COURSES + PARAPET_COURSES + mc;
    const y = PLINTH_TOP_Y + (c + 0.5) * COURSE_H;
    // Corner L-merlons
    for (const [cname, sx, sz] of corners) {
      addAshlarBlock({
        id: `mer_c${mc}_${cname}_0`,
        pos: [sx * (PARAPET_OUT - 0.50), y, sz * PARAPET_MID],
        size: [0.98, COURSE_H, MERLON_T],
        alongZ: false,
        course: c,
      });
      addAshlarBlock({
        id: `mer_c${mc}_${cname}_1`,
        pos: [sx * PARAPET_MID, y, sz * (PARAPET_IN - 0.25)],
        size: [MERLON_T, COURSE_H, 0.48],
        alongZ: true,
        course: c,
      });
    }
    // Mid-wall merlons (2 blocks per course on alternating courses for authentic stone bond)
    for (const [side, zSign] of [
      ["s", 1],
      ["n", -1],
    ] as const) {
      midOffsets.forEach((ox, i) => {
        if (mc % 2 === 0) {
          addAshlarBlock({
            id: `mer_c${mc}_${side}_${i}`,
            pos: [ox, y, zSign * PARAPET_MID],
            size: [MERLON_W, COURSE_H, MERLON_T],
            alongZ: false,
            course: c,
          });
        } else {
          const halfW = (MERLON_W - JOINT_GAP) * 0.5;
          addAshlarBlock({
            id: `mer_c${mc}_${side}_${i}a`,
            pos: [ox - (halfW + JOINT_GAP) * 0.5, y, zSign * PARAPET_MID],
            size: [halfW, COURSE_H, MERLON_T],
            alongZ: false,
            course: c,
          });
          addAshlarBlock({
            id: `mer_c${mc}_${side}_${i}b`,
            pos: [ox + (halfW + JOINT_GAP) * 0.5, y, zSign * PARAPET_MID],
            size: [halfW, COURSE_H, MERLON_T],
            alongZ: false,
            course: c,
          });
        }
      });
    }
    for (const [side, xSign] of [
      ["e", 1],
      ["w", -1],
    ] as const) {
      midOffsets.forEach((oz, i) => {
        if (mc % 2 === 0) {
          addAshlarBlock({
            id: `mer_c${mc}_${side}_${i}`,
            pos: [xSign * PARAPET_MID, y, oz],
            size: [MERLON_T, COURSE_H, MERLON_W],
            alongZ: true,
            course: c,
          });
        } else {
          const halfW = (MERLON_W - JOINT_GAP) * 0.5;
          addAshlarBlock({
            id: `mer_c${mc}_${side}_${i}a`,
            pos: [xSign * PARAPET_MID, y, oz - (halfW + JOINT_GAP) * 0.5],
            size: [MERLON_T, COURSE_H, halfW],
            alongZ: true,
            course: c,
          });
          addAshlarBlock({
            id: `mer_c${mc}_${side}_${i}b`,
            pos: [xSign * PARAPET_MID, y, oz + (halfW + JOINT_GAP) * 0.5],
            size: [MERLON_T, COURSE_H, halfW],
            alongZ: true,
            course: c,
          });
        }
      });
    }
  }

  // 6. Heavy ~3.5 m highland granite boulder (`collider: "convex"`, subdiv 4, 220 t).
  // Starts well above Frame 0's frustum (`y = 26.2 m`, `start: 0.35 s`), plunges slower and
  // lower into the mid-shaft wall (`y ~ 9.2 m` at `t ~ 2.02 s`), punches clean through into
  // the core, and ends partly buried in the slumped rubble mound with nothing balanced atop it.
  nodes.boulder = {
    transform: {
      position: [-21.6, 26.8, 2.2],
      rotation: [18, -32, 12],
    },
    mesh: {
      geometry: {
        model: {
          src: buildGraniteRockGlb({
            name: "granite_boulder",
            radius: 1.62,
            subdiv: 4,
            stretch: [1.14, 0.84, 1.06],
            uvScale: 0.52,
            seed: 9073,
            cleavagePlanes: 7,
            jaggedness: 0.24,
            cutBlend: 0.40,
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
      mass: 220000,
      friction: 0.56,
      bounce: 0.04,
      start: 0.35,
      velocity: [11.6, -1.7, -0.6],
      spin: [-4, -14, -26],
    },
  };

  const { posKeys, lookKeys } = buildCameraTracks();

  return defineScene({
    seed: 19,
    meta: {
      title: "Medieval stone tower strike",
      description: `A ~10.4 m medieval border stone keep (${blockCount} real-scale rough-hewn dynamic quarry-stone blocks at 2,400 kg/m³) atop a rocky Scottish highland knoll (collider: mesh), struck by a ~3.5 m, 220-ton falling granite boulder (collider: convex) at golden hour.`,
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
        density: 0.0030,
        start: 46,
        height: -1.2,
        height_falloff: 5.5,
        max_opacity: 0.32,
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
        strength: 0.96,
        softness: 0.80,
        distance: 50,
        cascades: 3,
        light_size: 1.15,
      },
      lights: {
        sun: {
          directional: {
            direction: [0.89, -0.25, -0.37],
            color: "#ffbe73",
            intensity: 4.9,
            cast_shadows: true,
          },
        },
        sky_fill: {
          hemisphere: {
            sky: "#6282b8",
            ground: "#483f2e",
            intensity: 0.62,
          },
        },
        rim_bounce: {
          directional: {
            direction: [-0.65, -0.35, 0.65],
            color: "#88a7d0",
            intensity: 0.24,
            cast_shadows: false,
          },
        },
      },
    },
    camera: {
      position: posKeys[0]!.value,
      target: lookKeys[0]!.value,
      fov: 38,
      near: 0.25,
      far: 500,
    },
    post: {
      msaa: 4,
      bloom: 0,
      tone_mapping: "aces",
      exposure: 1.02,
      ao: {
        radius: 0.96,
        strength: 1.50,
        power: 1.62,
        contact_shadows: 0.82,
        contact_length: 0.88,
        bias: 0.025,
      },
      grade: {
        contrast: 1.10,
        saturation: 1.02,
        temperature: 0.025,
        lift: [-0.005, -0.004, -0.002],
        gain: [1.03, 1.00, 0.96],
      },
      vignette: 0.20,
      grain: 0.014,
    },
    timeline: {
      duration: DURATION,
      loop: "once",
      tracks: {
        cam_pos: track("$camera", "position", posKeys, { curve: "smooth" }),
        cam_target: track("$camera", "look_at", lookKeys, { curve: "smooth" }),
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
  if (process.argv.includes("--write-glb")) {
    const outPath = resolve("apps/docs/public/showcase/physics-tower-strike/tower_meshes.glb");
    const bytes = buildSharedMeshesGlbBytes();
    writeFileSync(outPath, bytes);
    console.error(`Wrote ${outPath} (${bytes.byteLength} bytes)`);
  } else {
    const local = process.argv.includes("--local");
    const out = local ? buildScene(resolve("apps/docs/public/showcase/physics-tower-strike")) : scene;
    console.log(JSON.stringify(out, null, 2));
  }
}

export default scene;
