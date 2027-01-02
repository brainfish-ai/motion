// Meshes the engine's primitives don't cover: UV-mapped surfaces of revolution (bottles,
// cans, glasses), floors, the studio cyclorama, height fields and extruded outlines.

import { box, deform, extrude, modelGeometry, subdivide, toMesh, type Mesh } from "@motion-sdk/scene/model";
import type { Geometry, Vec3 } from "../engine/types";
import { fieldCells, fieldMesh, fieldRange } from "./heightfield";
import { scatterMesh, scatterRange, scatterTriangles } from "./scatter";

/** Edges sharper than this stay hard. */
const CREASE_COS = Math.cos((40 * Math.PI) / 180);

interface Row {
  r: number;
  y: number;
  nr: number;
  ny: number;
  v: number;
  /** Set when the next row belongs to the same profile segment. */
  joined: boolean;
}

/** Outward normal in the (radius, height) plane of a segment walked bottom to top. */
function segmentNormal([r0, y0]: [number, number], [r1, y1]: [number, number]): [number, number] {
  const length = Math.hypot(r1 - r0, y1 - y0);
  return [(y1 - y0) / length, -(r1 - r0) / length];
}

/** The profile bottom to top without repeated points, so normals face out. */
export function cleanProfile(points: [number, number][]): [number, number][] {
  const unique = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-6);
  return unique.length > 1 && unique[0][1] > unique[unique.length - 1][1] ? [...unique].reverse() : unique;
}

function rows(points: [number, number][]): Row[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const total = lengths[lengths.length - 1] || 1;
  const out: Row[] = [];
  for (let i = 0; i < points.length; i++) {
    const [r, y] = points[i];
    // v = 0 is the top of the image, so it sits at the top of the profile.
    const v = 1 - lengths[i] / total;
    const before = i > 0 ? segmentNormal(points[i - 1], points[i]) : null;
    const after = i < points.length - 1 ? segmentNormal(points[i], points[i + 1]) : null;
    if (before && after && before[0] * after[0] + before[1] * after[1] > CREASE_COS) {
      const n = [before[0] + after[0], before[1] + after[1]];
      const size = Math.hypot(n[0], n[1]) || 1;
      out.push({ r, y, nr: n[0] / size, ny: n[1] / size, v, joined: true });
      continue;
    }
    if (before) out.push({ r, y, nr: before[0], ny: before[1], v, joined: false });
    if (after) out.push({ r, y, nr: after[0], ny: after[1], v, joined: true });
  }
  return out;
}

/** Revolves `points` of `[radius, height]` about Y. u = 0.5 faces +z and grows to the right. */
export function revolve(points: [number, number][], segments: number): Mesh {
  const profile = rows(cleanProfile(points));
  const columns = segments + 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const row of profile) {
    for (let j = 0; j < columns; j++) {
      const u = j / segments;
      const angle = (u - 0.5) * Math.PI * 2;
      const [s, c] = [Math.sin(angle), Math.cos(angle)];
      positions.push(s * row.r, row.y, c * row.r);
      normals.push(s * row.nr, row.ny, c * row.nr);
      uvs.push(u, row.v);
    }
  }
  for (let i = 0; i < profile.length - 1; i++) {
    if (!profile[i].joined) continue;
    for (let j = 0; j < segments; j++) {
      const a = i * columns + j;
      const d = a + columns;
      indices.push(a, a + 1, d + 1, a, d + 1, d);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

/** A horizontal sheet facing up, with the image's top at the back. */
export function floorPlane(width: number, depth: number): Mesh {
  const [w, d] = [width / 2, depth / 2];
  return {
    positions: new Float32Array([-w, 0, d, w, 0, d, w, 0, -d, -w, 0, -d]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
}

/** Columns across the studio sheet: long thin triangles would show as creases in the light. */
const CYCLORAMA_COLUMNS = 32;

/**
 * A seamless backdrop: a floor curving up into a wall through a quarter circle, with exact
 * normals. The floor reaches 65% of `depth` toward the camera. UVs are metres along the sheet.
 */
export function cycloramaSheet(width: number, depth: number, height: number, radius: number): Mesh {
  const front = depth * 0.65;
  const back = depth * 0.35;
  const r = Math.min(radius, height, depth);
  const bend = -back + r;
  // [z, y, normal z, normal y] from the front edge to the top of the wall.
  const profile: [number, number, number, number][] = [];
  const line = (from: [number, number], to: [number, number], nz: number, ny: number, steps: number) => {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      profile.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, nz, ny]);
    }
  };
  line([front, 0], [bend, 0], 0, 1, 12);
  for (let i = 1; i <= 32; i++) {
    const a = (i / 32) * (Math.PI / 2);
    profile.push([bend - r * Math.sin(a), r - r * Math.cos(a), Math.sin(a), Math.cos(a)]);
  }
  if (height > r) line([-back, r + (height - r) / 8], [-back, height], 1, 0, 7);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let along = 0;
  profile.forEach(([z, y, nz, ny], i) => {
    if (i > 0) along += Math.hypot(z - profile[i - 1][0], y - profile[i - 1][1]);
    for (let j = 0; j <= CYCLORAMA_COLUMNS; j++) {
      const x = (j / CYCLORAMA_COLUMNS - 0.5) * width;
      positions.push(x, y, z);
      normals.push(0, ny, nz);
      uvs.push(x, -along);
    }
  });
  const columns = CYCLORAMA_COLUMNS + 1;
  for (let i = 0; i < profile.length - 1; i++) {
    for (let j = 0; j < CYCLORAMA_COLUMNS; j++) {
      const a = i * columns + j;
      const c = a + columns;
      indices.push(a, a + 1, c + 1, a, c + 1, c);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

/** A fixed pseudo-random number in -1..1 for a seed and index. */
function noise(seed: number, index: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(index + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2f);
  return (((h ^ (h >>> 13)) >>> 0) / 0xffffffff) * 2 - 1;
}

/**
 * A faceted block, such as ice: a box with support loops `bevel` in from each edge, its
 * points nudged by `irregularity`, subdivided once and fitted back to exactly `size`.
 */
export function facetedBox(size: Vec3, bevel: number, irregularity: number, seed: number): Mesh {
  const smallest = Math.min(...size);
  const edge = Math.min(Math.max(bevel, smallest * 0.08), smallest * 0.4);
  const jitter = smallest * 0.14 * Math.min(1, Math.max(0, irregularity));
  // The grid's coordinates are -1, -0.5, 0, 0.5 and 1 along each axis.
  const place = (t: number, half: number) => Math.sign(t) * (Math.abs(t) > 0.75 ? half : Math.abs(t) > 0.25 ? half - edge : 0);
  const rough = deform(box([2, 2, 2], { div: 4 }), (v, i) => [
    place(v[0], size[0] / 2) + noise(seed, i * 3) * jitter,
    place(v[1], size[1] / 2) + noise(seed, i * 3 + 1) * jitter,
    place(v[2], size[2] / 2) + noise(seed, i * 3 + 2) * jitter,
  ]);
  const mesh = toMesh(subdivide(rough, 1), { crease: 18, uv: "box" });
  const { positions, normals, uvs } = mesh;
  for (let axis = 0; axis < 3; axis++) {
    let low = Infinity;
    let high = -Infinity;
    for (let i = axis; i < positions.length; i += 3) {
      low = Math.min(low, positions[i]);
      high = Math.max(high, positions[i]);
    }
    // So the block still rests where a plain box of the same size would.
    for (let i = axis; i < positions.length; i += 3) positions[i] = ((positions[i] - low) / (high - low) - 0.5) * size[axis];
  }
  // One image across each face, like the engine's own box.
  for (let i = 0; i < positions.length / 3; i++) {
    const n = [Math.abs(normals[i * 3]), Math.abs(normals[i * 3 + 1]), Math.abs(normals[i * 3 + 2])];
    const [a, b] = n[0] >= n[1] && n[0] >= n[2] ? [2, 1] : n[1] >= n[2] ? [0, 2] : [0, 1];
    uvs[i * 2] = positions[i * 3 + a] / size[a] + 0.5;
    uvs[i * 2 + 1] = 0.5 - positions[i * 3 + b] / size[b];
  }
  return mesh;
}

/** Engine geometry for a document geometry; `open` marks single-sided shells. */
export interface Built {
  geometry: Record<string, unknown>;
  open: boolean;
}

const cache = new Map<string, Built>();
/** Above a document's 500 objects: any smaller and a full scene rebuilds its meshes on every compile. */
const CACHE_LIMIT = 600;

function build(shape: Geometry): Built {
  const model = (mesh: Mesh, name: string, open = false): Built => ({
    geometry: modelGeometry(mesh, { name }) as unknown as Record<string, unknown>,
    open,
  });
  switch (shape.type) {
    case "box": {
      const bevel = shape.bevel ?? 0;
      if (shape.irregularity) return model(facetedBox(shape.size, bevel, shape.irregularity, shape.seed ?? 1), "block");
      if (!bevel) return { geometry: { box: { size: shape.size } }, open: false };
      const radius = Math.min(bevel, Math.min(...shape.size) / 2);
      return { geometry: { rounded_box: { radius, size: shape.size } }, open: false };
    }
    case "sphere":
      return { geometry: { sphere: { radius: shape.radius, segments: 96 } }, open: false };
    case "cylinder":
      return { geometry: { cylinder: { radius: shape.radius, height: shape.height, segments: 64 } }, open: false };
    case "cone":
      return { geometry: { cone: { radius: shape.radius, height: shape.height, segments: 64 } }, open: false };
    case "torus":
      return { geometry: { torus: { radius: shape.radius, tube: shape.tube } }, open: false };
    case "capsule":
      return { geometry: { capsule: { radius: shape.radius, length: shape.length } }, open: false };
    case "plane":
      return model(floorPlane(shape.size[0], shape.size[1]), "plane", true);
    case "lathe": {
      const profile = cleanProfile(shape.points);
      const open = profile.length > 0 && (profile[0][0] > 1e-6 || profile[profile.length - 1][0] > 1e-6);
      return model(revolve(shape.points, shape.segments), "lathe", open);
    }
    case "cyclorama":
      return model(cycloramaSheet(shape.width, shape.depth, shape.height, shape.radius), "cyclorama", true);
    case "shape": {
      const { type: _, ...rest } = shape;
      return { geometry: { shape: rest }, open: true };
    }
    case "heightfield":
      return model(fieldMesh(shape), "heightfield", true);
    case "extrude": {
      const outline = { outer: shape.points, holes: shape.holes ?? [] };
      const solid = extrude(outline, shape.depth, { bevel: shape.bevel ?? 0, bevelSegments: 2, center: true });
      return model(toMesh(solid, { crease: 40, uv: "box" }), "extrude");
    }
    case "scatter":
      return model(scatterMesh(shape.shape, shape.items), `scatter_${shape.shape}`, shape.shape === "kelp");
  }
}

export function engineGeometry(shape: Geometry, live = false): Built {
  const key = `${live ? "live:" : ""}${JSON.stringify(shape)}`;
  const found = cache.get(key) ?? (live ? lighter(shape, build(shape)) : build(shape));
  cache.delete(key);
  cache.set(key, found);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return found;
}

/** A game redraws the scene every frame, so round parts get no more sides than their size shows. */
function lighter(shape: Geometry, built: Built): Built {
  if (shape.type === "sphere") {
    const segments = Math.round(Math.min(48, Math.max(12, shape.radius * 200)));
    return { ...built, geometry: { sphere: { radius: shape.radius, segments } } };
  }
  if (shape.type === "cylinder" || shape.type === "cone") {
    const segments = shape.radius < 0.1 ? 12 : 24;
    return { ...built, geometry: { [shape.type]: { radius: shape.radius, height: shape.height, segments } } };
  }
  return built;
}

/** Half extents of a geometry about the object's origin, as `[min, max]`. */
export function extent(shape: Geometry): [[number, number, number], [number, number, number]] {
  const sym = (x: number, y: number, z: number): [[number, number, number], [number, number, number]] => [
    [-x, -y, -z],
    [x, y, z],
  ];
  switch (shape.type) {
    case "box":
      return sym(shape.size[0] / 2, shape.size[1] / 2, shape.size[2] / 2);
    case "sphere":
      return sym(shape.radius, shape.radius, shape.radius);
    case "cylinder":
    case "cone":
      return sym(shape.radius, shape.height / 2, shape.radius);
    case "torus":
      return sym(shape.radius + shape.tube, shape.tube, shape.radius + shape.tube);
    case "capsule":
      return sym(shape.radius, shape.length / 2 + shape.radius, shape.radius);
    case "plane":
      return sym(shape.size[0] / 2, 0.002, shape.size[1] / 2);
    case "lathe": {
      const r = Math.max(...shape.points.map((p) => p[0]));
      const ys = shape.points.map((p) => p[1]);
      return [
        [-r, Math.min(...ys), -r],
        [r, Math.max(...ys), r],
      ];
    }
    case "cyclorama":
      return [
        [-shape.width / 2, 0, -shape.depth * 0.35],
        [shape.width / 2, shape.height, shape.depth * 0.65],
      ];
    case "shape": {
      const pad = (shape.stroke ?? 0) / 2;
      if (shape.rect) return sym(shape.rect[0] / 2 + pad, shape.rect[1] / 2 + pad, 0.02);
      if (shape.circle != null) return sym(shape.circle + pad, shape.circle + pad, 0.02);
      if (shape.ellipse) return sym(shape.ellipse[0] + pad, shape.ellipse[1] + pad, 0.02);
      const pts = shape.polygon ?? shape.bezier ?? shape.line;
      if (pts?.length) {
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        return [
          [Math.min(...xs) - pad, Math.min(...ys) - pad, -0.02],
          [Math.max(...xs) + pad, Math.max(...ys) + pad, 0.02],
        ];
      }
      return sym(0.5, 0.5, 0.02);
    }
    case "heightfield": {
      const [low, high] = fieldRange(shape);
      return [
        [-shape.size[0] / 2, low, -shape.size[1] / 2],
        [shape.size[0] / 2, high, shape.size[1] / 2],
      ];
    }
    case "extrude": {
      const xs = shape.points.map((p) => p[0]);
      const ys = shape.points.map((p) => p[1]);
      return [
        [Math.min(...xs), Math.min(...ys), -shape.depth / 2],
        [Math.max(...xs), Math.max(...ys), shape.depth / 2],
      ];
    }
    case "scatter":
      return scatterRange(shape.items);
  }
}

/** Rough triangle count, for the outliner. */
export function triangles(shape: Geometry): number {
  switch (shape.type) {
    case "box":
      return shape.irregularity ? 768 : shape.bevel ? 600 : 12;
    case "plane":
      return 2;
    case "sphere":
      return 96 * 48 * 2;
    case "cylinder":
    case "cone":
      return 64 * 4;
    case "torus":
      return 48 * 24 * 2;
    case "capsule":
      return 48 * 24 * 2;
    case "lathe":
      return (cleanProfile(shape.points).length - 1) * shape.segments * 2;
    case "cyclorama":
      return 52 * CYCLORAMA_COLUMNS * 2;
    case "shape":
      return shape.rect ? 2 : shape.circle != null || shape.ellipse ? 64 : 32;
    case "heightfield": {
      const [nx, nz] = fieldCells(shape);
      return nx * nz * 2;
    }
    case "extrude":
      return (shape.points.length + (shape.holes ?? []).flat().length) * (shape.bevel ? 12 : 4);
    case "scatter":
      return scatterTriangles(shape.shape, shape.items.length);
  }
}
