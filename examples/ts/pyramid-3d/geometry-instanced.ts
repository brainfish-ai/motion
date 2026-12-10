/**
 * GPU-instanced masonry geometry for pyramid interior.
 * ONE shared block mesh, many instances with transforms/tints.
 * Target: <100 draw calls for mid-range phone performance.
 */

import { type Node, type Vec3, type Color } from "@motion-sdk/scene";
import { modelMesh, type Mesh } from "@motion-sdk/scene/model";

/** Seed-based deterministic random */
function rng(seed: number): () => number {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0xffffffff);
  };
}

/** Create shared beveled block mesh (used by all instances) */
export function createBlockMesh(): Mesh {
  // Standard block: 1m × 0.5m × 0.6m with 2cm bevel
  const w = 1.0, h = 0.5, d = 0.6;
  const bevel = 0.02; // 2cm - visible and realistic
  
  // 8 inner corners (beveled)
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  
  const v: Vec3[] = [
    // Bottom
    [-w/2+bevel, -h/2+bevel, -d/2+bevel],
    [ w/2-bevel, -h/2+bevel, -d/2+bevel],
    [ w/2-bevel, -h/2+bevel,  d/2-bevel],
    [-w/2+bevel, -h/2+bevel,  d/2-bevel],
    // Top
    [-w/2+bevel,  h/2-bevel, -d/2+bevel],
    [ w/2-bevel,  h/2-bevel, -d/2+bevel],
    [ w/2-bevel,  h/2-bevel,  d/2-bevel],
    [-w/2+bevel,  h/2-bevel,  d/2-bevel],
  ];
  
  // 6 faces with flat normals
  const faces: Array<[Vec3, number[]]> = [
    [[0, -1, 0], [0, 3, 2, 1]], // Bottom
    [[0, 1, 0], [4, 5, 6, 7]],  // Top
    [[0, 0, -1], [0, 1, 5, 4]], // Front
    [[0, 0, 1], [2, 3, 7, 6]],  // Back
    [[-1, 0, 0], [0, 4, 7, 3]], // Left
    [[1, 0, 0], [1, 2, 6, 5]],  // Right
  ];
  
  // Simple box-mapped UVs (one quad per face)
  const faceUVs = [[0,0], [1,0], [1,1], [0,1]];
  
  const uvs: number[] = [];
  
  faces.forEach(([normal, face]) => {
    const baseIdx = positions.length / 3;
    face.forEach((vi, i) => {
      positions.push(...v[vi]);
      normals.push(...normal);
      uvs.push(...faceUVs[i]);
    });
    // Two triangles per quad
    indices.push(baseIdx, baseIdx+1, baseIdx+2);
    indices.push(baseIdx, baseIdx+2, baseIdx+3);
  });
  
  // Add white vertex colors to prevent renderer from using normals as colors
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

/** Block instance with transform and tint */
export interface BlockInstance {
  position: Vec3;
  rotation?: Vec3; // degrees
  scale?: Vec3;
  tint?: Color; // Slight color variation
}

/** Frame of a straight run that slopes in the y-z plane toward -z. */
interface RunFrame {
  start: Vec3;
  dir: Vec3;
  up: Vec3;
  len: number;
  /** Pitch about +x in degrees: box local -z follows `dir`, local +y follows `up`. */
  pitch: number;
}

function runFrame(start: Vec3, end: Vec3): RunFrame {
  const d: Vec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
  const len = Math.hypot(...d);
  const dir = d.map((v) => v / len) as Vec3;
  const a = Math.asin(dir[1]);
  return { start, dir, up: [0, Math.cos(a), Math.sin(a)], len, pitch: (a * 180) / Math.PI };
}

/** A box `size` = [across, up, along] centred `along`/`side`/`up` in the run's frame. */
function runBox(f: RunFrame, along: number, side: number, up: number, size: Vec3): BlockInstance {
  return {
    position: [
      f.start[0] + f.dir[0] * along + side,
      f.start[1] + f.dir[1] * along + f.up[1] * up,
      f.start[2] + f.dir[2] * along + f.up[2] * up,
    ],
    rotation: [f.pitch, 0, 0],
    scale: size,
  };
}

/** Lay one course of blocks between `from` and `to` along the run, joints staggered by `offset`. */
function course(
  f: RunFrame,
  random: () => number,
  from: number,
  to: number,
  offset: number,
  side: number,
  up: number,
  across: number,
  height: number,
  nominal: number,
  push: (b: BlockInstance) => void
) {
  let a = from - offset;
  while (a < to - 1e-3) {
    const l = nominal * (0.85 + random() * 0.3);
    const a0 = Math.max(a, from);
    const a1 = Math.min(a + l, to);
    if (a1 - a0 > 0.05) {
      // 1 cm of overlap hides hairline cracks between neighbours.
      push(runBox(f, (a0 + a1) / 2, side, up, [across, height, a1 - a0 + 0.01]));
    }
    a += l;
  }
}

/**
 * Passage with courses parallel to its slope, like the real ones: smooth
 * ramped floor, walls in running bond, a flat ceiling slab.
 */
export function buildPassageInstanced(
  startPos: Vec3,
  endPos: Vec3,
  width: number,
  height: number,
  blockHeight: number,
  material: "limestone" | "granite" | "floor" | "ceiling",
  seed: number
): { instances: BlockInstance[]; nodeIds: string[] } {
  const instances: BlockInstance[] = [];
  const nodeIds: string[] = [];
  const random = rng(seed);
  const f = runFrame(startPos, endPos);
  const wallDepth = 0.6;
  const courses = Math.max(1, Math.round(height / blockHeight));
  const ch = height / courses;
  const put = (prefix: string) => (b: BlockInstance) => {
    instances.push(b);
    nodeIds.push(`${prefix}_${instances.length}`);
  };

  for (let k = 0; k < courses; k++) {
    const offset = (k % 2) * 0.55;
    for (const s of [-1, 1]) {
      course(f, random, 0, f.len, offset, s * (width / 2 + wallDepth / 2), ch * (k + 0.5), wallDepth, ch, 1.1, put(material));
    }
  }
  const half = width / 2 + wallDepth;
  for (const s of [-1, 1]) {
    course(f, random, 0, f.len, s > 0 ? 0.35 : 0, (s * half) / 2, height + blockHeight / 2, half, blockHeight, 1.1, put("ceiling"));
    course(f, random, 0, f.len, s > 0 ? 0 : 0.5, (s * half) / 2, -blockHeight / 2, half, blockHeight, 1.1, put("floor"));
  }
  return { instances, nodeIds };
}

/**
 * Grand Gallery: a straight wall to `baseHeight`, then corbelled courses
 * each stepping in, side ramps along the floor, closed at both ends. The
 * walls and roof run past the upper end so the vertical end wall closes
 * the whole tilted cross-section.
 */
export function buildGalleryInstanced(
  startPos: Vec3,
  endPos: Vec3,
  floorWidth: number,
  totalHeight: number,
  corbelCourses: number,
  blockHeight: number,
  seed: number,
  openings: { start: { width: number; height: number }; end: { width: number; height: number } }
): { instances: BlockInstance[]; nodeIds: string[] } {
  const instances: BlockInstance[] = [];
  const nodeIds: string[] = [];
  const random = rng(seed);
  const f = runFrame(startPos, endPos);
  const wallD = 0.6;
  const put = (prefix: string) => (b: BlockInstance) => {
    instances.push(b);
    nodeIds.push(`${prefix}_${instances.length}`);
  };
  const lime = put("limestone");

  const baseHeight = 1.0;
  const corbelHeight = (totalHeight - baseHeight) / corbelCourses;
  const inset = 0.08;
  const tilt = Math.abs(Math.tan((f.pitch * Math.PI) / 180));
  const runOn = totalHeight * tilt + 1.0;
  const outer = floorWidth / 2 + wallD;

  for (const s of [-1, 1]) {
    for (let k = 0; k < 2; k++) {
      course(f, random, 0, f.len + runOn, k * 0.6, s * (floorWidth / 2 + wallD / 2), (k + 0.5) * (baseHeight / 2), wallD, baseHeight / 2, 1.2, lime);
    }
    for (let c = 0; c < corbelCourses; c++) {
      const w = floorWidth / 2 - (c + 1) * inset;
      course(f, random, 0, f.len + runOn, (c % 2) * 0.6, s * (w + wallD / 2), baseHeight + (c + 0.5) * corbelHeight, wallD, corbelHeight, 1.2, lime);
    }
    // Side ramps either side of the central channel.
    course(f, random, 0, f.len, 0.3, s * (floorWidth / 2 - 0.26), 0.25, 0.52, 0.5, 1.4, put("floor"));
  }
  const roofW = floorWidth - 2 * (corbelCourses * inset) + 2 * wallD;
  course(f, random, 0, f.len + runOn, 0.4, 0, totalHeight + blockHeight / 2, roofW, blockHeight, 1.3, put("ceiling"));
  // Central channel between the ramps.
  course(f, random, 0, f.len, 0, 0, -blockHeight / 2, floorWidth - 1.04, blockHeight, 1.2, put("floor"));
  for (const s of [-1, 1]) {
    course(f, random, 0, f.len, 0.5, s * (floorWidth / 2 + wallD / 2 - 0.26), -blockHeight / 2, wallD + 0.52, blockHeight, 1.2, put("floor"));
  }

  // Lower end: perpendicular to the slope, open where the passage enters.
  const o = openings.start;
  for (const b of rectBlocks(-outer, outer, -0.5, totalHeight + 1, o)) {
    lime(runBox(f, -wallD / 2, (b[0] + b[1]) / 2, (b[2] + b[3]) / 2, [b[1] - b[0], b[3] - b[2], wallD]));
  }

  // Upper end: a vertical wall, open into the next chamber.
  const e = openings.end;
  const top = totalHeight / Math.cos((f.pitch * Math.PI) / 180) + 1.0;
  const z = endPos[2] - wallD / 2;
  for (const b of rectBlocks(-outer, outer, -blockHeight, top, e)) {
    lime({ position: [endPos[0] + (b[0] + b[1]) / 2, endPos[1] + (b[2] + b[3]) / 2, z], scale: [b[1] - b[0], b[3] - b[2], wallD] });
  }
  return { instances, nodeIds };
}

/** Vertical wall across the end of a level room at `at`, open from the floor in the middle. */
export function buildEndWall(
  at: Vec3,
  outerWidth: number,
  height: number,
  opening: { width: number; height: number },
  thickness: number,
  material: "limestone" | "granite"
): { instances: BlockInstance[]; nodeIds: string[] } {
  const z = at[2] - thickness / 2;
  const instances: BlockInstance[] = rectBlocks(-outerWidth / 2, outerWidth / 2, 0, height, opening).map((b) => ({
    position: [at[0] + (b[0] + b[1]) / 2, at[1] + (b[2] + b[3]) / 2, z],
    scale: [b[1] - b[0], b[3] - b[2], thickness],
  }));
  return { instances, nodeIds: instances.map((_, i) => `${material}_end_${i}`) };
}

/**
 * Block-sized pieces `[x0, x1, y0, y1]` in running bond filling a wall
 * rectangle, leaving a centred opening from y = 0. Each block shows the
 * whole dressed-face texture, so blocks stay near its proportions.
 */
function rectBlocks(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  opening: { width: number; height: number },
  bw = 1.0,
  bh = 0.6
): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  const rows = Math.max(1, Math.round((y1 - y0) / bh));
  const h = (y1 - y0) / rows;
  const ox = opening.width / 2;
  for (let r = 0; r < rows; r++) {
    const a = y0 + r * h;
    const b = a + h;
    const cut = a < opening.height - 1e-3 && b > 1e-3;
    const spans: Array<[number, number]> = cut ? [[x0, -ox], [ox, x1]] : [[x0, x1]];
    for (const [s0, s1] of spans) {
      const n = Math.max(1, Math.round((s1 - s0) / bw));
      const w = (s1 - s0) / n;
      const shift = r % 2 && n > 1 ? w / 2 : 0;
      const edges = [s0];
      for (let i = 1; i < n + (shift ? 1 : 0); i++) edges.push(Math.min(s1, s0 + i * w - shift));
      edges.push(s1);
      for (let i = 0; i + 1 < edges.length; i++) {
        if (edges[i + 1] - edges[i] > 0.05) out.push([edges[i], edges[i + 1], a, b]);
      }
    }
    // A row cut by the opening's top keeps a lintel course over it.
    if (cut && b > opening.height + 1e-3) out.push([-ox, ox, opening.height, b]);
  }
  return out;
}

/** Build rectangular chamber (instanced) */
export function buildChamberInstanced(
  center: Vec3,
  width: number,
  height: number,
  depth: number,
  blockHeight: number,
  material: "limestone" | "granite",
  seed: number,
  /** Opening in the north (+z) wall, from the floor up. */
  door?: { x: number; width: number; height: number }
): { instances: BlockInstance[]; nodeIds: string[] } {
  const instances: BlockInstance[] = [];
  const nodeIds: string[] = [];
  const random = rng(seed);
  
  const wallD = 0.8;
  const inDoor = (x0: number, x1: number, y: number) =>
    !!door && y < -height / 2 + door.height - 1e-3 && x1 > door.x - door.width / 2 && x0 < door.x + door.width / 2;
  let instanceId = 0;
  
  // Floor
  for (let x = -width/2; x < width/2; x += 1.0) {
    for (let z = -depth/2; z < depth/2; z += 1.0) {
      const bw = Math.min(1.0, width/2 - x + 0.01);
      const bd = Math.min(1.0, depth/2 - z + 0.01);
      const tintVar = 0.95 + random() * 0.1;
      
      instances.push({
        position: [center[0] + x + bw/2, center[1] - height/2 - blockHeight/2, center[2] + z + bd/2],
        scale: [bw, blockHeight, bd],
        tint: `#${Math.floor(212*tintVar).toString(16).padStart(2,'0')}${Math.floor(168*tintVar).toString(16).padStart(2,'0')}${Math.floor(116*tintVar).toString(16).padStart(2,'0')}` as Color,
      });
      nodeIds.push(`floor_${instanceId++}`);
    }
  }
  
  // Walls (courses)
  for (let y = -height/2; y < height/2; y += blockHeight) {
    const tintVar = 0.95 + random() * 0.1;
    const tint: Color = material === "granite" 
      ? `#${Math.floor(107*tintVar).toString(16).padStart(2,'0')}${Math.floor(82*tintVar).toString(16).padStart(2,'0')}${Math.floor(72*tintVar).toString(16).padStart(2,'0')}` as Color
      : `#${Math.floor(200*tintVar).toString(16).padStart(2,'0')}${Math.floor(184*tintVar).toString(16).padStart(2,'0')}${Math.floor(154*tintVar).toString(16).padStart(2,'0')}` as Color;
    
    // Front/back walls
    for (let x = -width/2; x < width/2; x += 1.0) {
      const bw = Math.min(1.0, width/2 - x + 0.01);
      
      instances.push({
        position: [center[0] + x + bw/2, center[1] + y + blockHeight/2, center[2] - depth/2 - wallD/2],
        scale: [bw, blockHeight, wallD],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
      
      if (inDoor(x, x + bw, y)) continue;
      instances.push({
        position: [center[0] + x + bw/2, center[1] + y + blockHeight/2, center[2] + depth/2 + wallD/2],
        scale: [bw, blockHeight, wallD],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
    }
    
    // Left/right walls
    for (let z = -depth/2; z < depth/2; z += 1.0) {
      const bd = Math.min(1.0, depth/2 - z + 0.01);
      
      instances.push({
        position: [center[0] - width/2 - wallD/2, center[1] + y + blockHeight/2, center[2] + z + bd/2],
        scale: [wallD, blockHeight, bd],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
      
      instances.push({
        position: [center[0] + width/2 + wallD/2, center[1] + y + blockHeight/2, center[2] + z + bd/2],
        scale: [wallD, blockHeight, bd],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
    }
  }
  
  // Ceiling
  for (let x = -width/2 - wallD; x < width/2 + wallD; x += 1.0) {
    for (let z = -depth/2 - wallD; z < depth/2 + wallD; z += 1.0) {
      const bw = Math.min(1.0, width/2 + wallD - x + 0.01);
      const bd = Math.min(1.0, depth/2 + wallD - z + 0.01);
      const tintVar = 0.95 + random() * 0.1;
      const tint: Color = material === "granite"
        ? `#${Math.floor(107*tintVar).toString(16).padStart(2,'0')}${Math.floor(82*tintVar).toString(16).padStart(2,'0')}${Math.floor(72*tintVar).toString(16).padStart(2,'0')}` as Color
        : `#${Math.floor(200*tintVar).toString(16).padStart(2,'0')}${Math.floor(184*tintVar).toString(16).padStart(2,'0')}${Math.floor(154*tintVar).toString(16).padStart(2,'0')}` as Color;
      
      instances.push({
        position: [center[0] + x + bw/2, center[1] + height/2 + blockHeight/2, center[2] + z + bd/2],
        scale: [bw, blockHeight, bd],
        tint,
      });
      nodeIds.push(`ceiling_${instanceId++}`);
    }
  }
  
  return { instances, nodeIds };
}
