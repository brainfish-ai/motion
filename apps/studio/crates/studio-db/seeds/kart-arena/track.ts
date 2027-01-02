// A circuit is read from the scene: its checkpoints, in order, shape a closed
// road, and the boost pads, barriers and cones count wherever they stand.
// The seed generator draws the road with the same maths, so Edit mode and Play
// agree until something is moved.

import { clamp, levelsOf, type Entity, type Vec3 } from "@motion-sdk/game";

export interface Gate {
  x: number;
  z: number;
  width: number;
}

export interface CircuitPlan {
  /** The level group's id. */
  id: string;
  name: string;
  width: number;
  /** Road pieces the scene draws the circuit with. */
  pieces: number;
  origin: [number, number];
  /** Checkpoints relative to `origin`, starting on the start line. */
  points: [number, number][];
}

export const CIRCUITS: CircuitPlan[] = [
  {
    id: "meadow",
    name: "Meadow Loop",
    width: 9.4,
    pieces: 144,
    origin: [0, 0],
    points: [[-4, 26], [16, 26], [32, 21], [38, 6], [32, -7], [18, -7], [8, -13], [8, -24], [-6, -28], [-26, -27], [-38, -16], [-33, -3], [-22, 3], [-27, 13], [-36, 19], [-30, 27]],
  },
  {
    id: "canyon",
    name: "Canyon Dash",
    width: 8.6,
    pieces: 190,
    origin: [180, 0],
    points: [
      [-6, 28], [18, 28], [34, 24], [38, 11], [28, 4], [14, 5], [6, -2], [12, -11], [28, -13], [36, -22], [28, -31], [10, -29],
      [-2, -18], [-14, -18], [-24, -30], [-36, -26], [-38, -13], [-28, -5], [-16, 0], [-18, 10], [-32, 13], [-37, 23], [-26, 30],
    ],
  },
];

export interface Sample {
  x: number;
  z: number;
  /** Unit direction of travel. */
  tx: number;
  tz: number;
  /** 1/m, positive where the road turns right. */
  curve: number;
  /** Half road width. */
  half: number;
}

export interface Located {
  index: number;
  /** Metres along the lap. */
  s: number;
  /** Metres right of the centre line. */
  lat: number;
}

const DENSE = 24;
const SMOOTHING = 14;

type Point = [number, number, number];

/** Centripetal Catmull-Rom, so tight checkpoint spacing never loops the road. */
function catmullRom(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const knot = (a: Point, b: Point) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-3;
  const t1 = knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const join = (a: Point, b: Point, ta: number, tb: number): Point => {
    const w = (u - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
  };
  const a1 = join(p0, p1, 0, t1);
  const a2 = join(p1, p2, t1, t2);
  const a3 = join(p2, p3, t2, t3);
  return join(join(a1, a2, 0, t2), join(a2, a3, t1, t3), t1, t2);
}

export class Circuit {
  readonly samples: Sample[];
  readonly length: number;
  readonly step: number;

  /** `count` evenly spaced samples of the closed curve through `gates`. */
  constructor(gates: readonly Gate[], count: number) {
    const n = gates.length;
    const points = gates.map((g): Point => [g.x, g.z, g.width / 2]);
    const dense: Point[] = [];
    for (let i = 0; i < n; i++) {
      const at = (k: number) => points[(i + k + n) % n]!;
      for (let j = 0; j < DENSE; j++) dense.push(catmullRom(at(-1), at(0), at(1), at(2), j / DENSE));
    }
    const along = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1]!;
      const b = dense[i % dense.length]!;
      along.push(along[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = along[dense.length]!;
    let even: Point[] = [];
    for (let i = 0, j = 0; i < count; i++) {
      const s = (total * i) / count;
      while (along[j + 1]! < s) j++;
      const a = dense[j]!;
      const b = dense[(j + 1) % dense.length]!;
      const f = (s - along[j]!) / (along[j + 1]! - along[j]! || 1);
      even.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
    }
    for (let pass = 0; pass < SMOOTHING; pass++) {
      even = even.map((p, i) => {
        const a = even[(i + count - 1) % count]!;
        const b = even[(i + 1) % count]!;
        return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4, p[2]];
      });
    }
    let length = 0;
    for (let i = 0; i < count; i++) {
      const b = even[(i + 1) % count]!;
      length += Math.hypot(b[0] - even[i]![0], b[1] - even[i]![1]);
    }
    this.length = length;
    this.step = length / count;
    const heading = (i: number) => {
      const a = even[(i + count - 1) % count]!;
      const b = even[(i + 1) % count]!;
      return Math.atan2(b[0] - a[0], b[1] - a[1]);
    };
    this.samples = even.map(([x, z, half], i) => {
      const h = heading(i);
      const turn = wrapAngle(heading((i + 1) % count) - heading((i + count - 1) % count));
      return { x, z, half, tx: Math.sin(h), tz: Math.cos(h), curve: -turn / (2 * this.step) };
    });
  }

  wrap(s: number): number {
    return ((s % this.length) + this.length) % this.length;
  }

  sample(s: number): Sample {
    const i = Math.floor(this.wrap(s) / this.step) % this.samples.length;
    return this.samples[i]!;
  }

  /** The point `lat` metres right of the centre line, `s` metres round. */
  point(s: number, lat = 0): { x: number; z: number; yaw: number; half: number; curve: number } {
    const w = this.wrap(s) / this.step;
    const i = Math.floor(w) % this.samples.length;
    const f = w - Math.floor(w);
    const a = this.samples[i]!;
    const b = this.samples[(i + 1) % this.samples.length]!;
    const tx = a.tx + (b.tx - a.tx) * f;
    const tz = a.tz + (b.tz - a.tz) * f;
    return {
      x: a.x + (b.x - a.x) * f - tz * lat,
      z: a.z + (b.z - a.z) * f + tx * lat,
      yaw: Math.atan2(tx, tz),
      half: a.half,
      curve: a.curve,
    };
  }

  /** Nearest place on the road. With a hint only the stretch around it is searched, so a shortcut does not skip ahead. */
  locate(x: number, z: number, hint?: number): Located {
    const n = this.samples.length;
    let index = 0;
    let best = Infinity;
    const from = hint === undefined ? 0 : hint - 10;
    const to = hint === undefined ? n - 1 : hint + 14;
    for (let k = from; k <= to; k++) {
      const i = ((k % n) + n) % n;
      const p = this.samples[i]!;
      const d = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
      if (d < best) {
        best = d;
        index = i;
      }
    }
    const p = this.samples[index]!;
    const dx = x - p.x;
    const dz = z - p.z;
    const ahead = clamp(dx * p.tx + dz * p.tz, -this.step, this.step);
    return { index, s: this.wrap(index * this.step + ahead), lat: -dx * p.tz + dz * p.tx };
  }
}

export function wrapAngle(a: number): number {
  return a - Math.PI * 2 * Math.floor((a + Math.PI) / (Math.PI * 2));
}

export interface Piece {
  x: number;
  z: number;
  /** Degrees about Y. */
  yaw: number;
  width: number;
  length: number;
}

export interface RoadPieces {
  road: Piece[];
  left: Piece[];
  right: Piece[];
  dash: Piece[];
}

const DEG = 180 / Math.PI;
/** Corners tighter than this radius get wide kerbs. */
const KERB_RADIUS = 20;

/** The boxes that draw the road, its kerbs and its centre dashes. */
export function roadPieces(circuit: Circuit): RoadPieces {
  const s = circuit.samples;
  const n = s.length;
  const between = (ax: number, az: number, bx: number, bz: number, width: number, extra: number): Piece => ({
    x: (ax + bx) / 2,
    z: (az + bz) / 2,
    yaw: Math.atan2(bx - ax, bz - az) * DEG,
    width,
    length: Math.hypot(bx - ax, bz - az) + extra,
  });
  const out: RoadPieces = { road: [], left: [], right: [], dash: [] };
  for (let i = 0; i < n; i++) {
    const a = s[i]!;
    const b = s[(i + 1) % n]!;
    const turn = Math.abs(a.curve) * circuit.step;
    out.road.push(between(a.x, a.z, b.x, b.z, a.half * 2, a.half * turn + 0.15));
    const sharp = Math.abs(a.curve) > 1 / KERB_RADIUS || Math.abs(b.curve) > 1 / KERB_RADIUS;
    for (const side of [-1, 1] as const) {
      const width = sharp ? 0.95 : 0.3;
      const off = side * (a.half + width / 2 - 0.22);
      const offB = side * (b.half + width / 2 - 0.22);
      const piece = between(a.x - a.tz * off, a.z + a.tx * off, b.x - b.tz * offB, b.z + b.tx * offB, width, 0.06);
      (side < 0 ? out.left : out.right).push(piece);
    }
    if (i % 4 === 1) out.dash.push(between(a.x, a.z, b.x, b.z, 0.16, 0));
  }
  return out;
}

export const pieceId = (level: string, kind: keyof RoadPieces, i: number) => `${level}_${kind}_${String(i).padStart(3, "0")}`;

/** Box height and centre height of each road layer, so their tops stack without fighting. */
export const ROAD_LAYERS: Record<keyof RoadPieces, { height: number; y: number }> = {
  road: { height: 0.04, y: 0 },
  left: { height: 0.08, y: 0 },
  right: { height: 0.08, y: 0 },
  dash: { height: 0.02, y: 0.02 },
};

/** Where the moving parts sit on a kart, shared by the scene and the game. */
export const KART_RIG = { ride: 0.02, wheelX: 0.6, wheelY: 0.25, frontZ: 0.55, rearZ: -0.55, flameX: 0.22, flameY: 0.4, flameZ: -0.86, flameLength: 0.5 };

/** Pools of small things the game shows and hides; the scene builds the same ids. */
export const POOLS = { dust: 28, spark_blue: 4, spark_orange: 4, streak: 14, confetti: 40, lamp_red: 3, lamp_green: 3 };

export const poolIds = (name: keyof typeof POOLS): string[] => Array.from({ length: POOLS[name] }, (_, i) => `${name}_${i}`);

/** Gantry height over the start line, where the start lamps hang. */
export const GANTRY_HEIGHT = 5.4;

export interface Pad {
  id: string;
  x: number;
  z: number;
  /** Radians about Y. */
  yaw: number;
  halfX: number;
  halfZ: number;
  boost: number;
}

export interface Solid {
  id: string;
  x: number;
  z: number;
  yaw: number;
  halfX: number;
  halfZ: number;
}

export interface Loose {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
}

/** What one level of the scene holds that a race cares about. */
export interface LevelLayout {
  id: string;
  name: string;
  /** The level group itself, to convert world places into its children's. */
  group: Entity | null;
  gates: Gate[];
  pads: Pad[];
  solids: Solid[];
  loose: Loose[];
  /** Road pieces of each kind that the scene has. */
  pieces: Record<keyof RoadPieces, number>;
}

const RAD = Math.PI / 180;

function halfExtents(e: Entity): [number, number] {
  const size: Vec3 = e.collider?.size ?? e.size ?? [1, 1, 1];
  return [Math.abs(size[0] * e.scale[0]) / 2, Math.abs(size[2] * e.scale[2]) / 2];
}

/** Level `number` (0 based) of the scene, or the built-in plan when the scene has none. */
export function readLevel(entities: readonly Entity[], number: number): LevelLayout {
  const plan = CIRCUITS[number] ?? CIRCUITS[0]!;
  const group = levelsOf(entities)[number] ?? null;
  const mine = group ? entities.filter((e) => e.level === group.id && e.visible) : [];
  const gates = mine
    .filter((e) => e.controller?.type === "checkpoint")
    .sort((a, b) => (a.controller!.params.order ?? 0) - (b.controller!.params.order ?? 0))
    .map((e) => ({ x: e.position[0], z: e.position[2], width: e.controller!.params.width ?? plan.width }));
  const pads = mine
    .filter((e) => e.controller?.type === "boost_pad")
    .map((e): Pad => {
      const [halfX, halfZ] = halfExtents(e);
      return { id: e.id, x: e.position[0], z: e.position[2], yaw: e.rotation[1] * RAD, halfX, halfZ, boost: e.controller!.params.boost ?? 1 };
    });
  const solids = mine
    .filter((e) => e.rigidBody?.type === "static" && e.collider && e.collider.shape !== "plane")
    .map((e): Solid => {
      const [halfX, halfZ] = halfExtents(e);
      return { id: e.id, x: e.position[0], z: e.position[2], yaw: e.rotation[1] * RAD, halfX, halfZ };
    });
  const loose = mine
    .filter((e) => e.rigidBody?.type === "dynamic" && e.collider)
    .map((e): Loose => {
      const [halfX, halfZ] = halfExtents(e);
      return { id: e.id, x: e.position[0], y: e.position[1], z: e.position[2], yaw: e.rotation[1], radius: Math.max(halfX, halfZ) };
    });
  const count = (kind: string) => mine.filter((e) => e.id.startsWith(`${group!.id}_${kind}_`)).length;
  return {
    id: group?.id ?? plan.id,
    name: group?.name ?? plan.name,
    group,
    gates: gates.length >= 3 ? gates : plan.points.map(([x, z]) => ({ x: x + plan.origin[0], z: z + plan.origin[1], width: plan.width })),
    pads,
    solids,
    loose,
    pieces: { road: count("road"), left: count("left"), right: count("right"), dash: count("dash") },
  };
}
