// The puzzle as the scene describes it. Everything here is read from the
// objects' places and components, so moving a domino, a step or a chalk pin in
// Edit mode changes the level that is played.

import { clamp, eulerFromBasis, levelsOf, type Entity, type Vec3 } from "@motion-sdk/game";

export type Quat = [number, number, number, number];

/** Where a movable piece stands: the middle of its base and its heading. */
export interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export type Role = "fixed" | "starter" | "gate" | "spare";

export interface Piece {
  id: string;
  role: Role;
  half: Vec3;
  mass: number;
  friction: number;
  restitution: number;
  /** Where the scene has it: the middle of the box and its turn. */
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
}

export interface Solid {
  id: string;
  position: Vec3;
  rotation: Quat;
  half: Vec3;
  friction: number;
  restitution: number;
}

export interface Marble {
  id: string;
  position: Vec3;
  radius: number;
  mass: number;
  friction: number;
  restitution: number;
  scale: Vec3;
}

export interface Target extends Solid {
  scale: Vec3;
  /** The marble, not a domino, has to reach it. */
  marble: boolean;
  /** A flag cloth that climbs its pole when the target is hit. */
  cloth: { id: string; position: Vec3; scale: Vec3 } | null;
}

export interface Level {
  id: string;
  name: string;
  origin: Vec3;
  turn: Quat;
  scale: Vec3;
  felt: { x: number; z: number; halfX: number; halfZ: number; top: number; friction: number; restitution: number };
  pieces: Piece[];
  solids: Solid[];
  marble: Marble | null;
  target: Target | null;
  route: Route;
}

// Turns ---------------------------------------------------------------------

const RAD = Math.PI / 180;

function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** XYZ Euler degrees, the order the scene uses. */
export function quatOfEuler([x, y, z]: Vec3): Quat {
  const half = RAD / 2;
  const qx: Quat = [Math.sin(x * half), 0, 0, Math.cos(x * half)];
  const qy: Quat = [0, Math.sin(y * half), 0, Math.cos(y * half)];
  const qz: Quat = [0, 0, Math.sin(z * half), Math.cos(z * half)];
  return quatMul(quatMul(qx, qy), qz);
}

export const quatOfYaw = (yaw: number): Quat => quatOfEuler([0, yaw, 0]);

export function spin([qx, qy, qz, qw]: Quat, [x, y, z]: Vec3): Vec3 {
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx];
}

export const eulerOfQuat = (q: Quat): Vec3 => eulerFromBasis(spin(q, [1, 0, 0]), spin(q, [0, 1, 0]), spin(q, [0, 0, 1]));

/** A domino looks the same turned half way round, so headings live in (-90, 90]. */
export function wrapYaw(yaw: number): number {
  const turned = ((((yaw + 90) % 180) + 180) % 180) - 90;
  return turned <= -90 + 1e-6 ? 90 : turned;
}

/** The heading of a box's local +X, flattened onto the table. */
export function yawOfQuat(q: Quat): number {
  const [x, , z] = spin(q, [1, 0, 0]);
  return wrapYaw(Math.atan2(-z, x) / RAD);
}

export const heading = (yaw: number): [number, number] => [Math.cos(yaw * RAD), -Math.sin(yaw * RAD)];

// The chalk line --------------------------------------------------------------

export interface OnRoute {
  /** Metres along the line from its start. */
  s: number;
  /** Metres off the line. */
  off: number;
  x: number;
  z: number;
  yaw: number;
}

export class Route {
  readonly points: [number, number][];
  readonly length: number;
  readonly #from: number[] = [];

  constructor(points: [number, number][]) {
    this.points = points;
    let total = 0;
    for (let i = 0; i < points.length; i++) {
      if (i > 0) total += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
      this.#from.push(total);
    }
    this.length = total;
  }

  /** The point `s` metres along, with the line's heading there. */
  at(s: number): OnRoute {
    const p = this.points;
    if (p.length < 2) return { s: 0, off: 0, x: p[0]?.[0] ?? 0, z: p[0]?.[1] ?? 0, yaw: 0 };
    let i = 1;
    while (i < p.length - 1 && this.#from[i]! < s) i++;
    const [ax, az] = p[i - 1]!;
    const [bx, bz] = p[i]!;
    const len = this.#from[i]! - this.#from[i - 1]! || 1;
    const t = (clamp(s, 0, this.length) - this.#from[i - 1]!) / len;
    return { s, off: 0, x: ax + (bx - ax) * t, z: az + (bz - az) * t, yaw: wrapYaw(Math.atan2(az - bz, bx - ax) / RAD) };
  }

  nearest(x: number, z: number): OnRoute {
    let best: OnRoute = { s: 0, off: Infinity, x, z, yaw: 0 };
    for (let i = 1; i < this.points.length; i++) {
      const [ax, az] = this.points[i - 1]!;
      const [bx, bz] = this.points[i]!;
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / len2, 0, 1);
      const px = ax + dx * t;
      const pz = az + dz * t;
      const off = Math.hypot(x - px, z - pz);
      if (off < best.off) best = { s: this.#from[i - 1]! + Math.sqrt(len2) * t, off, x: px, z: pz, yaw: wrapYaw(Math.atan2(-dz, dx) / RAD) };
    }
    return best;
  }
}

// Reading the scene -------------------------------------------------------------

const halfOf = (e: Entity): Vec3 => {
  const size = e.collider?.size ?? e.size ?? [1, 1, 1];
  return [Math.abs(size[0] * e.scale[0]) / 2, Math.abs(size[1] * e.scale[1]) / 2, Math.abs(size[2] * e.scale[2]) / 2];
};

function roleOf(e: Entity): Role {
  const type = e.controller?.type;
  return type === "starter" || type === "gate" || type === "spare" ? type : "fixed";
}

export function readLevels(entities: readonly Entity[]): Level[] {
  return levelsOf(entities).map((group): Level => {
    const mine = entities.filter((e) => e.level === group.id && e.visible);
    const surface = (e: Entity) => ({ friction: e.rigidBody?.friction ?? 0.6, restitution: e.rigidBody?.restitution ?? 0.08 });
    const felt = mine.find((e) => e.rigidBody && e.collider?.shape === "plane");
    const dynamic = mine.filter((e) => e.rigidBody?.type === "dynamic");
    const pieces = dynamic
      .filter((e) => e.collider?.shape === "box" && e.size)
      .map(
        (e): Piece => ({
          id: e.id,
          role: roleOf(e),
          half: halfOf(e),
          mass: e.rigidBody!.mass ?? 0.6,
          ...surface(e),
          position: e.position,
          rotation: quatOfEuler(e.rotation),
          scale: e.scale,
        }),
      );
    const solid = (e: Entity): Solid => ({ id: e.id, position: e.position, rotation: quatOfEuler(e.rotation), half: halfOf(e), ...surface(e) });
    const solids = mine.filter((e) => e.rigidBody && e.rigidBody.type !== "dynamic" && e.collider?.shape === "box" && e.controller?.type !== "goal").map(solid);
    const ball = dynamic.find((e) => e.collider?.shape === "sphere");
    const goal = mine.find((e) => e.controller?.type === "goal");
    const cloth = goal && mine.find((e) => e.id === `${goal.id}_cloth`);
    const pins = mine.filter((e) => e.controller?.type === "route").sort((a, b) => (a.controller!.params.order ?? 0) - (b.controller!.params.order ?? 0));
    return {
      id: group.id,
      name: group.name,
      origin: group.position,
      turn: quatOfEuler(group.rotation),
      scale: group.scale,
      felt: felt
        ? { x: felt.position[0], z: felt.position[2], halfX: halfOf(felt)[0], halfZ: halfOf(felt)[2], top: felt.position[1] + halfOf(felt)[1], ...surface(felt) }
        : { x: group.position[0], z: group.position[2], halfX: 6, halfZ: 4, top: 0, friction: 0.6, restitution: 0.1 },
      pieces,
      solids,
      marble: ball
        ? { id: ball.id, position: ball.position, radius: halfOf(ball)[0], mass: ball.rigidBody!.mass ?? 0.4, ...surface(ball), scale: ball.scale }
        : null,
      target: goal
        ? {
            ...solid(goal),
            scale: goal.scale,
            marble: !!goal.controller!.params.marble,
            cloth: cloth ? { id: cloth.id, position: cloth.position, scale: cloth.scale } : null,
          }
        : null,
      route: new Route(pins.map((p) => [p.position[0], p.position[2]])),
    };
  });
}

/** Scene nodes the game moves for these levels. */
export const levelNodes = (levels: Level[]): string[] =>
  levels.flatMap((l) => [
    l.id,
    ...l.pieces.map((p) => p.id),
    ...(l.marble ? [l.marble.id] : []),
    ...(l.target ? [l.target.id] : []),
    ...(l.target?.cloth ? [l.target.cloth.id] : []),
  ]);

/** World place into the level group's local space, which is what a pose holds. */
export function toLocal(level: Level, world: Vec3): Vec3 {
  const [x, y, z, w] = level.turn;
  const local = spin([-x, -y, -z, w], [world[0] - level.origin[0], world[1] - level.origin[1], world[2] - level.origin[2]]);
  return [local[0] / (level.scale[0] || 1), local[1] / (level.scale[1] || 1), local[2] / (level.scale[2] || 1)];
}

export function localTurn(level: Level, q: Quat): Vec3 {
  const [x, y, z, w] = level.turn;
  return eulerOfQuat(quatMul([-x, -y, -z, w], q));
}

// Room to stand -----------------------------------------------------------------

export interface Footprint {
  x: number;
  z: number;
  yaw: number;
  halfX: number;
  halfZ: number;
}

/** Separating axes for two turned rectangles on the table. */
export function footprintsOverlap(a: Footprint, b: Footprint): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const box of [a, b]) {
    const [ux, uz] = heading(box.yaw);
    for (const [nx, nz] of [
      [ux, uz],
      [-uz, ux],
    ] as const) {
      const reach = (f: Footprint) => {
        const [fx, fz] = heading(f.yaw);
        return f.halfX * Math.abs(fx * nx + fz * nz) + f.halfZ * Math.abs(-fz * nx + fx * nz);
      };
      if (Math.abs(dx * nx + dz * nz) >= reach(a) + reach(b)) return false;
    }
  }
  return true;
}

/** The surface a domino would stand on, or `null` where it cannot stand level. */
export function standingHeight(
  level: Level,
  piece: Pick<Piece, "half">,
  x: number,
  z: number,
  yaw: number,
  drop: (x: number, z: number) => number,
): number | null {
  const [hx, , hz] = piece.half;
  const { felt } = level;
  const [ux, uz] = heading(yaw);
  const heights: number[] = [];
  for (const [a, b] of [
    [0, 0],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    const px = x + ux * hx * a - uz * hz * b;
    const pz = z + uz * hx * a + ux * hz * b;
    if (Math.abs(px - felt.x) > felt.halfX || Math.abs(pz - felt.z) > felt.halfZ) return null;
    heights.push(drop(px, pz));
  }
  const top = Math.max(...heights);
  return top - Math.min(...heights) > 0.012 ? null : top;
}

/** Whether a standing piece at `at` would cut into another one or the target. */
export function blocked(level: Level, piece: Piece, at: Placement, others: { piece: Piece; at: Placement }[]): boolean {
  const own: Footprint = { x: at.x, z: at.z, yaw: at.yaw, halfX: piece.half[0] + 0.01, halfZ: piece.half[2] + 0.01 };
  for (const o of others) {
    if (o.piece.id === piece.id || Math.abs(o.at.y - at.y) > piece.half[1] * 2) continue;
    if (footprintsOverlap(own, { x: o.at.x, z: o.at.z, yaw: o.at.yaw, halfX: o.piece.half[0], halfZ: o.piece.half[2] })) return true;
  }
  for (const solid of [level.target, level.marble && { position: level.marble.position, rotation: [0, 0, 0, 1] as Quat, half: [level.marble.radius, level.marble.radius, level.marble.radius] as Vec3 }]) {
    if (!solid) continue;
    if (solid.position[1] - solid.half[1] > at.y + piece.half[1] * 2) continue;
    if (footprintsOverlap(own, { x: solid.position[0], z: solid.position[2], yaw: yawOfQuat(solid.rotation), halfX: solid.half[0], halfZ: solid.half[2] })) return true;
  }
  return false;
}

// Solving ---------------------------------------------------------------------

export interface Move {
  /** A piece already on the table that has to move, or `null` for a spare. */
  id: string | null;
  x: number;
  z: number;
  yaw: number;
}

export interface Standing {
  piece: Piece;
  at: Placement;
}

const headingGap = (a: number, b: number) => Math.abs(wrapYaw(a - b));

/**
 * What a careful player would do: put strays back on the line, then fill every
 * gap too long to bridge with evenly spaced spares.
 */
export function solve(level: Level, standing: Standing[], spares: number, reach: number, fits: (s: number) => boolean): Move[] {
  const moves: Move[] = [];
  const taken: number[] = [];
  for (const { piece, at } of standing) {
    const on = level.route.nearest(at.x, at.z);
    const stray = piece.role === "gate" || piece.role === "spare";
    if (stray && (on.off > 0.08 || headingGap(at.yaw, on.yaw) > 20)) moves.push({ id: piece.id, x: on.x, z: on.z, yaw: on.yaw });
    if (on.off < 0.3 || stray) taken.push(on.s);
  }
  taken.sort((a, b) => a - b);
  // The last gap can be the one up to the marble, which a domino has to touch.
  const marble = level.marble ? level.route.nearest(level.marble.position[0], level.marble.position[2]).s - level.marble.radius * 0.7 : null;
  if (marble !== null && level.target?.marble) taken.push(marble);
  let left = spares;
  for (let i = 1; i < taken.length && left > 0; i++) {
    const gap = taken[i]! - taken[i - 1]!;
    const toMarble = i === taken.length - 1 && marble !== null && level.target?.marble;
    const count = Math.min(left, Math.ceil(gap / reach - 1e-6) - (toMarble ? 0 : 1));
    for (let k = 1; k <= count; k++) {
      let s = taken[i - 1]! + (gap * k) / (count + (toMarble ? 0.6 : 1));
      // Step off an edge a domino cannot stand on.
      for (let nudge = 1; nudge <= 6 && !fits(s); nudge++) s += (nudge % 2 ? 1 : -1) * nudge * 0.04;
      const on = level.route.at(s);
      moves.push({ id: null, x: on.x, z: on.z, yaw: on.yaw });
      left--;
    }
  }
  return moves;
}
