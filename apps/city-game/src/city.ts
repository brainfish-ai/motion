/**
 * The city: an N x N grid of blocks separated by two-lane roads, generated
 * from a seed. Everything here is plain data (rectangles and heights); the
 * scene builder turns it into Motion SDK nodes and the physics collides
 * against the same rectangles.
 */
import type { Color } from "@motion-sdk/scene";
import { Rng } from "./rng";

/** Half width of a tree-trunk collider and of a lamp-post collider, metres. */
export const TRUNK = 0.25;
export const POST = 0.12;

/** Where a block's four street lamps stand (shared by the scene and the colliders). */
export function lampPosts(o: Rect): [number, number][] {
  return [
    [o.x0 + 1, o.z0 + 1],
    [o.x1 - 1, o.z0 + 1],
    [o.x0 + 1, o.z1 - 1],
    [o.x1 - 1, o.z1 - 1],
  ];
}

/** Distance between road center lines, metres. */
export const BLOCK = 48;
/** Road width (two lanes plus gutters). */
export const ROAD = 14;
/** Sidewalk width inside each block. */
export const WALK = 4;
/** Blocks per side. Roads run along k * BLOCK for k = 0..N. */
export const N = 8;
export const SIZE = N * BLOCK;
/** Lane center offset from the road center line (traffic drives on the right). */
export const LANE = 3.2;

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** A street-lamp post: solid for cars and people, but too thin to block anyone's line of sight. */
  post?: boolean;
}

export interface Building extends Rect {
  h: number;
  color: Color;
  roof: Color;
  neon?: { color: Color; side: 0 | 1 | 2 | 3 };
  units: Rect[];
}

export type BlockKind = "buildings" | "park" | "plaza";

export interface Block {
  i: number;
  j: number;
  kind: BlockKind;
  /** Outer edge of the sidewalk. */
  outer: Rect;
  /** Inner lot, inside the sidewalk. */
  lot: Rect;
}

export interface Tree {
  x: number;
  z: number;
  r: number;
}

export interface City {
  seed: number;
  blocks: Block[];
  buildings: Building[];
  trees: Tree[];
  /** Solid rectangles for collision (buildings, tree trunks, the city edge). */
  solids: Rect[];
  /** solids bucketed per BLOCK cell for quick lookups. */
  cells: Map<number, Rect[]>;
  /** Phone booths where missions start. */
  booths: [number, number][];
}

/** The city's four districts (original names), by quadrant. */
export const DISTRICTS = ["Neon Heights", "Old Harbour", "Glasswater", "Pylon Park"] as const;

export function district(x: number, z: number): string {
  return DISTRICTS[(x < SIZE / 2 ? 0 : 1) + (z < SIZE / 2 ? 0 : 2)];
}

const FACADES: Color[] = ["#6b6f7d", "#8a7f74", "#5d6a73", "#7a6a80", "#8f8f8a", "#4f5866", "#7d6458", "#55606b", "#9a8c7a"];
const ROOFS: Color[] = ["#2b2e38", "#33363f", "#3b3530", "#2a3236", "#3a3a42"];
export const NEON: Color[] = ["#ff2bd6", "#22e6ff", "#ffb020", "#7dff4a", "#ff4040", "#a46bff"];

export function cellKey(cx: number, cz: number): number {
  return (cx + 4) * 1000 + (cz + 4);
}

function addCells(cells: Map<number, Rect[]>, r: Rect) {
  const pad = 3;
  const cx0 = Math.floor((r.x0 - pad) / BLOCK);
  const cx1 = Math.floor((r.x1 + pad) / BLOCK);
  const cz0 = Math.floor((r.z0 - pad) / BLOCK);
  const cz1 = Math.floor((r.z1 + pad) / BLOCK);
  for (let cx = cx0; cx <= cx1; cx++)
    for (let cz = cz0; cz <= cz1; cz++) {
      const k = cellKey(cx, cz);
      let list = cells.get(k);
      if (!list) cells.set(k, (list = []));
      list.push(r);
    }
}

/** Solid rectangles near (x, z). */
export function solidsNear(city: City, x: number, z: number): readonly Rect[] {
  return city.cells.get(cellKey(Math.floor(x / BLOCK), Math.floor(z / BLOCK))) ?? [];
}

export function generateCity(seed = 2026): City {
  const rng = new Rng(seed);
  const blocks: Block[] = [];
  const buildings: Building[] = [];
  const trees: Tree[] = [];
  const half = ROAD / 2;
  const center = SIZE / 2;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const outer = { x0: i * BLOCK + half, z0: j * BLOCK + half, x1: (i + 1) * BLOCK - half, z1: (j + 1) * BLOCK - half };
      const lot = { x0: outer.x0 + WALK, z0: outer.z0 + WALK, x1: outer.x1 - WALK, z1: outer.z1 - WALK };
      const r = rng.next();
      const kind: BlockKind = r < 0.1 ? "park" : r < 0.18 ? "plaza" : "buildings";
      blocks.push({ i, j, kind, outer, lot });
      const cx = (outer.x0 + outer.x1) / 2;
      const cz = (outer.z0 + outer.z1) / 2;
      const downtown = Math.max(0, 1 - Math.hypot(cx - center, cz - center) / (SIZE * 0.45));
      if (kind === "park") {
        for (let t = 0; t < 7; t++)
          trees.push({ x: rng.range(lot.x0 + 2, lot.x1 - 2), z: rng.range(lot.z0 + 2, lot.z1 - 2), r: rng.range(1.6, 2.8) });
        continue;
      }
      const lots: Rect[] = [];
      if (kind === "plaza") {
        // A low building on one half, open plaza (with a phone booth later) on the other.
        lots.push({ x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: (lot.z0 + lot.z1) / 2 - 1 });
      } else {
        const split = rng.int(4);
        const mx = rng.range(0.4, 0.6) * (lot.x1 - lot.x0) + lot.x0;
        const mz = rng.range(0.4, 0.6) * (lot.z1 - lot.z0) + lot.z0;
        const g = 1;
        if (split === 0) lots.push({ ...lot });
        else if (split === 1) lots.push({ ...lot, x1: mx - g }, { ...lot, x0: mx + g });
        else if (split === 2) lots.push({ ...lot, z1: mz - g }, { ...lot, z0: mz + g });
        else
          lots.push(
            { x0: lot.x0, z0: lot.z0, x1: mx - g, z1: mz - g },
            { x0: mx + g, z0: lot.z0, x1: lot.x1, z1: mz - g },
            { x0: lot.x0, z0: mz + g, x1: mx - g, z1: lot.z1 },
            { x0: mx + g, z0: mz + g, x1: lot.x1, z1: lot.z1 },
          );
      }
      for (const l of lots) {
        const h = Math.round(5 + rng.range(0, 7) + downtown * downtown * rng.range(6, 16));
        const units: Rect[] = [];
        const nu = rng.int(3);
        for (let u = 0; u < nu; u++) {
          const w = rng.range(1.5, 3.5);
          const d = rng.range(1.5, 3.5);
          const ux = rng.range(l.x0 + 1, l.x1 - 1 - w);
          const uz = rng.range(l.z0 + 1, l.z1 - 1 - d);
          units.push({ x0: ux, z0: uz, x1: ux + w, z1: uz + d });
        }
        buildings.push({
          ...l,
          h: kind === "plaza" ? 5 : h,
          color: rng.pick(FACADES),
          roof: rng.pick(ROOFS),
          neon: rng.chance(0.55) ? { color: rng.pick(NEON), side: rng.int(4) as 0 | 1 | 2 | 3 } : undefined,
          units,
        });
      }
    }
  const solids: Rect[] = buildings.map(({ x0, z0, x1, z1 }) => ({ x0, z0, x1, z1 }));
  // Tree trunks are drawn 0.5 m square (scene.ts); the collider is the trunk plus a 5 cm skin.
  for (const t of trees) solids.push({ x0: t.x - TRUNK, z0: t.z - TRUNK, x1: t.x + TRUNK, z1: t.z + TRUNK });
  // Street lamps stand on the four corners of every block's sidewalk (scene.ts draws them 0.18 m square).
  for (const b of blocks)
    for (const [lx, lz] of lampPosts(b.outer)) solids.push({ x0: lx - POST, z0: lz - POST, x1: lx + POST, z1: lz + POST, post: true });
  // The city edge: walls just outside the ring road.
  const e = half + 1;
  const big = 40;
  solids.push(
    { x0: -e - big, z0: -e - big, x1: -e, z1: SIZE + e + big },
    { x0: SIZE + e, z0: -e - big, x1: SIZE + e + big, z1: SIZE + e + big },
    { x0: -e - big, z0: -e - big, x1: SIZE + e + big, z1: -e },
    { x0: -e - big, z0: SIZE + e, x1: SIZE + e + big, z1: SIZE + e + big },
  );
  // Booths: one by the starting corner, then the open half of each plaza (or random corners).
  const booths: [number, number][] = [[4 * BLOCK + half + 2.6, 4 * BLOCK + half + 24]];
  for (const b of blocks) {
    if (booths.length >= 5) break;
    if (b.kind !== "plaza") continue;
    booths.push([(b.lot.x0 + b.lot.x1) / 2, (b.lot.z0 * 0.25 + b.lot.z1 * 0.75)]);
  }
  while (booths.length < 5) {
    const b = blocks[rng.int(blocks.length)];
    booths.push([b.outer.x1 - 1.8, (b.outer.z0 + b.outer.z1) / 2]);
  }
  for (const [x, z] of booths) solids.push({ x0: x - 0.55, z0: z - 0.55, x1: x + 0.55, z1: z + 0.55 });
  const cells = new Map<number, Rect[]>();
  for (const s of solids) addCells(cells, s);
  return { seed, blocks, buildings, trees, solids, cells, booths };
}

/** World position of intersection (i, j). */
export function node(i: number, j: number): [number, number] {
  return [i * BLOCK, j * BLOCK];
}

/** Whether (x, z) lies on a road surface. */
export function onRoad(x: number, z: number): boolean {
  const h = ROAD / 2;
  const mx = ((x % BLOCK) + BLOCK) % BLOCK;
  const mz = ((z % BLOCK) + BLOCK) % BLOCK;
  return mx < h || mx > BLOCK - h || mz < h || mz > BLOCK - h;
}

/** Height of the ground at (x, z): road 0, sidewalk 0.24, inner lot 0.29. */
export function groundY(x: number, z: number): number {
  if (onRoad(x, z)) return 0;
  const h = ROAD / 2;
  const mx = ((x % BLOCK) + BLOCK) % BLOCK;
  const mz = ((z % BLOCK) + BLOCK) % BLOCK;
  const inner = h + WALK;
  if (x < 0 || z < 0 || x > SIZE || z > SIZE) return 0;
  return mx > inner && mx < BLOCK - inner && mz > inner && mz < BLOCK - inner ? 0.29 : 0.24;
}
