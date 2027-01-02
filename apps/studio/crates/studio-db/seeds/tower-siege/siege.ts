// The siege itself: what the scene says is on the field, the physics world built
// from it, where a stone would fly, and the gunner that plays the catapult.
//
// Objects say what they are through components: a level group marks a castle, a
// rigid body marks something physics moves, and a controller of type
// "catapult", "arm", "stone" or "crown" marks the parts the game treats apart.

import type { Physics, PhysicsWorld, Quat } from "@motion-sdk/core/physics";
import { clamp, eulerFromBasis, levelsOf, lerp, rng, type Entity, type Rng, type Skill, type Vec3, type VirtualInput } from "@motion-sdk/game";

import { CONFIG } from "./config";

export const GRAVITY = 9.81;

/** Arm angles about Z in degrees: resting, fully drawn, and where the stone leaves. */
export const ARM = { length: 1.9, loaded: 12, drawn: 36, release: -95, swing: 0.16 };

const RAD = Math.PI / 180;

// Rotations ------------------------------------------------------------------

export const quatMul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

/** XYZ Euler degrees, the order the renderer uses. */
export function quatFromEuler([x, y, z]: Vec3): Quat {
  const half = RAD / 2;
  const qx: Quat = [Math.sin(x * half), 0, 0, Math.cos(x * half)];
  const qy: Quat = [0, Math.sin(y * half), 0, Math.cos(y * half)];
  const qz: Quat = [0, 0, Math.sin(z * half), Math.cos(z * half)];
  return quatMul(quatMul(qx, qy), qz);
}

export function rotateBy([qx, qy, qz, qw]: Quat, v: Vec3): Vec3 {
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [v[0] + qw * tx + qy * tz - qz * ty, v[1] + qw * ty + qz * tx - qx * tz, v[2] + qw * tz + qx * ty - qy * tx];
}

export const eulerOfQuat = (q: Quat): Vec3 => eulerFromBasis(rotateBy(q, [1, 0, 0]), rotateBy(q, [0, 1, 0]), rotateBy(q, [0, 0, 1]));

// The field ------------------------------------------------------------------

export interface Piece {
  id: string;
  name: string;
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
  half: Vec3;
  /** Set for round pieces. */
  radius: number | null;
  mass: number;
  friction: number;
  restitution: number;
  crown: boolean;
}

export interface Castle {
  id: string;
  name: string;
  order: number;
  /** The level group's own place: castles are laid out side by side. */
  origin: Vec3;
  euler: Vec3;
  scale: Vec3;
  blocks: Piece[];
  /** Static colliders inside the level, such as a rock ledge. */
  ledges: Piece[];
}

export interface CatapultSpec {
  id: string;
  position: Vec3;
  arm: { id: string; position: Vec3 } | null;
  params: Record<string, number>;
}

export interface Field {
  castles: Castle[];
  catapult: CatapultSpec;
  stones: Piece[];
  ground: { height: number; friction: number; restitution: number };
  ledges: Piece[];
}

function pieceOf(e: Entity): Piece {
  const size = e.collider?.size ?? e.size ?? [1, 1, 1];
  const half: Vec3 = [
    Math.max(0.02, (Math.abs(size[0] * e.scale[0]) || 0.1) / 2),
    Math.max(0.02, (Math.abs(size[1] * e.scale[1]) || 0.1) / 2),
    Math.max(0.02, (Math.abs(size[2] * e.scale[2]) || 0.1) / 2),
  ];
  return {
    id: e.id,
    name: e.name,
    position: [...e.position],
    rotation: quatFromEuler(e.rotation),
    scale: [...e.scale],
    half,
    radius: e.collider?.shape === "sphere" ? Math.max(...half) : null,
    mass: e.rigidBody?.mass ?? 5,
    friction: e.rigidBody?.friction ?? 0.7,
    restitution: e.rigidBody?.restitution ?? 0.1,
    crown: e.controller?.type === "crown",
  };
}

const byName = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id, undefined, { numeric: true });

export function readField(entities: readonly Entity[]): Field {
  const shown = entities.filter((e) => e.visible);
  const solid = shown.filter((e) => e.rigidBody);
  const ofType = (type: string) => shown.filter((e) => e.controller?.type === type);
  const dynamic = solid.filter((e) => e.rigidBody!.type === "dynamic" && e.controller?.type !== "stone");
  const ledge = solid.filter((e) => e.rigidBody!.type !== "dynamic" && e.collider?.shape !== "plane" && e.size);
  const castles = levelsOf(entities).map(
    (group): Castle => ({
      id: group.id,
      name: group.name,
      order: group.levelOrder!,
      origin: [...group.position],
      euler: [...group.rotation],
      scale: [...group.scale],
      blocks: dynamic.filter((e) => e.level === group.id).map(pieceOf),
      ledges: ledge.filter((e) => e.level === group.id).map(pieceOf),
    }),
  );
  const cannon = ofType("catapult")[0];
  const arm = ofType("arm")[0];
  const plane = solid.find((e) => e.collider?.shape === "plane");
  // Without any level group the whole field is one castle.
  if (!castles.length) castles.push({ id: "", name: "Castle", order: 1, origin: [0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1], blocks: dynamic.map(pieceOf), ledges: [] });
  return {
    castles,
    catapult: {
      id: cannon?.id ?? "catapult",
      position: cannon ? [...cannon.position] : [-12, 0, 0],
      arm: arm ? { id: arm.id, position: [...arm.position] } : null,
      params: cannon?.controller?.params ?? {},
    },
    stones: ofType("stone").sort(byName).map(pieceOf),
    ground: {
      height: plane ? plane.position[1] + ((plane.size?.[1] ?? 0) * plane.scale[1]) / 2 : 0,
      friction: plane?.rigidBody?.friction ?? 0.8,
      restitution: plane?.rigidBody?.restitution ?? 0.25,
    },
    ledges: ledge.filter((e) => !e.level).map(pieceOf),
  };
}

// The catapult ---------------------------------------------------------------

export interface Range {
  stones: number;
  minSpeed: number;
  maxSpeed: number;
  minAngle: number;
  maxAngle: number;
}

export function rangeOf(params: Record<string, number>, order: number): Range {
  return {
    stones: Math.max(1, Math.round((params[`stones_level_${order}`] ?? params.stones ?? 4) + CONFIG.spareStones)),
    minSpeed: params.min_power ?? 8,
    maxSpeed: params.power ?? 20,
    minAngle: params.min_angle ?? 8,
    maxAngle: params.max_angle ?? 62,
  };
}

export const speedOf = (range: Range, power: number): number => lerp(range.minSpeed, range.maxSpeed, clamp(power, 0, 1));

/** Where the cup is, relative to the arm's pivot, when the arm is at `angle`. */
export const cupAt = (angle: number): Vec3 => [-ARM.length * Math.cos(angle * RAD), -ARM.length * Math.sin(angle * RAD), 0];

export const releasePoint = (pivot: Vec3): Vec3 => {
  const cup = cupAt(ARM.release);
  return [pivot[0] + cup[0], pivot[1] + cup[1], pivot[2]];
};

export const launchVelocity = (range: Range, angle: number, power: number): Vec3 => {
  const v = speedOf(range, power);
  return [v * Math.cos(angle * RAD), v * Math.sin(angle * RAD), 0];
};

// Physics --------------------------------------------------------------------

export interface Posed {
  position: Vec3;
  rotation: Quat;
}

export interface Stage {
  world: PhysicsWorld;
  /** Body ids in the order of the castle's blocks. */
  blocks: number[];
  stones: number[];
}

/** A world holding one castle, with its blocks where `at` says (their authored places by default). */
export function buildStage(physics: Physics, field: Field, castle: Castle, at?: readonly Posed[]): Stage {
  const world = physics.createWorld();
  world.plane([0, 1, 0], field.ground.height, { material: { friction: field.ground.friction, restitution: field.ground.restitution } });
  for (const p of [...field.ledges, ...castle.ledges]) {
    world.box(p.half, { position: p.position, rotation: p.rotation, material: { friction: p.friction, restitution: p.restitution } });
  }
  const blocks = castle.blocks.map((p, i) => {
    const options = {
      kind: "dynamic" as const,
      mass: Math.max(0.1, p.mass),
      position: at?.[i]?.position ?? p.position,
      rotation: at?.[i]?.rotation ?? p.rotation,
      material: { friction: p.friction, restitution: p.restitution },
    };
    return p.radius === null ? world.box(p.half, options) : world.sphere(p.radius, options);
  });
  return { world, blocks, stones: [] };
}

export function addStone(stage: Stage, stone: Piece, position: Vec3, velocity: Vec3): number {
  const id = stage.world.sphere(stone.radius ?? stone.half[0], {
    kind: "dynamic",
    mass: Math.max(0.1, stone.mass * CONFIG.stoneWeight),
    position,
    velocity,
    material: { friction: stone.friction, restitution: stone.restitution },
  });
  stage.stones.push(id);
  return id;
}

/** Rolling resistance, so a spent stone comes to rest instead of rolling off. */
export function dragStones(stage: Stage, ground: number, radius: number, dt: number): void {
  for (const id of stage.stones) {
    const s = stage.world.state(id);
    if (!s || s.position[1] > ground + radius + 0.03) continue;
    const speed = Math.hypot(s.velocity[0], s.velocity[2]);
    if (speed < 1e-3) continue;
    const keep = speed < 0.4 ? 0 : Math.max(0, 1 - (1.1 + 1.6 / speed) * dt);
    stage.world.setState(id, {
      velocity: [s.velocity[0] * keep, s.velocity[1], s.velocity[2] * keep],
      spin: [s.spin[0] * keep, s.spin[1] * keep, s.spin[2] * keep],
    });
  }
}

/** Whether a block has been knocked from where it stood. */
export function knocked(rest: Posed, now: Posed): boolean {
  const dx = now.position[0] - rest.position[0];
  const dy = now.position[1] - rest.position[1];
  const dz = now.position[2] - rest.position[2];
  if (dx * dx + dz * dz > CONFIG.dislodgeDistance ** 2 || dy < -0.42) return true;
  const a = rotateBy(rest.rotation, [0, 1, 0]);
  const b = rotateBy(now.rotation, [0, 1, 0]);
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < Math.cos(CONFIG.dislodgeTilt * RAD);
}

// Where a stone would go -----------------------------------------------------

export interface Obstacle {
  index: number;
  x: number;
  y: number;
  /** Half extents of the world-aligned bounds, as seen from the side. */
  w: number;
  h: number;
}

export function obstacleOf(index: number, p: Piece, now: Posed): Obstacle {
  const axes = [rotateBy(now.rotation, [p.half[0], 0, 0]), rotateBy(now.rotation, [0, p.half[1], 0]), rotateBy(now.rotation, [0, 0, p.half[2]])];
  return {
    index,
    x: now.position[0],
    y: now.position[1],
    w: Math.abs(axes[0]![0]) + Math.abs(axes[1]![0]) + Math.abs(axes[2]![0]),
    h: Math.abs(axes[0]![1]) + Math.abs(axes[1]![1]) + Math.abs(axes[2]![1]),
  };
}

export interface Strike {
  /** The obstacle's index, or -1 for the ground or nothing. */
  index: number;
  time: number;
  position: Vec3;
  speed: number;
}

/** The first thing a stone of `radius` meets on its way, without changing anything. */
export function firstStrike(from: Vec3, velocity: Vec3, radius: number, ground: number, obstacles: readonly Obstacle[]): Strike {
  const step = 1 / 60;
  const grow = radius * 0.85;
  for (let t = step; t < 6; t += step) {
    const x = from[0] + velocity[0] * t;
    const y = from[1] + velocity[1] * t - 0.5 * GRAVITY * t * t;
    const vy = velocity[1] - GRAVITY * t;
    for (const o of obstacles) {
      if (Math.abs(x - o.x) < o.w + grow && Math.abs(y - o.y) < o.h + grow) {
        return { index: o.index, time: t, position: [x, y, from[2]], speed: Math.hypot(velocity[0], vy) };
      }
    }
    if (y < ground + radius) return { index: -1, time: t, position: [x, y, from[2]], speed: Math.hypot(velocity[0], vy) };
  }
  return { index: -1, time: 6, position: from, speed: 0 };
}

// The gunner -----------------------------------------------------------------

export interface Aim {
  angle: number;
  power: number;
}

export interface GunnerView {
  phase: "intro" | "aim" | "throw" | "flight" | "won" | "lost";
  /** Seconds in this phase. */
  since: number;
  /** Counts shots fired over the whole session. */
  shots: number;
  angle: number;
  power: number;
  range: Range;
  from: Vec3;
  field: Field;
  castle: Castle;
  rest: readonly Posed[];
  now: readonly Posed[];
  /** Where the stones already thrown are lying. */
  spent: readonly Posed[];
  stone: Piece;
  physics: Physics;
}

interface Candidate extends Aim {
  score: number;
  target: number;
}

interface Rehearsal {
  stage: Stage;
  stoneId: number;
  aim: Aim;
  ticks: number;
  limit: number;
}

/** Simulation ticks a rehearsal runs per game step, to keep frames smooth. */
const REHEARSAL_SLICE = 20;

/** Plays by picking a shot, turning the catapult to it and firing, the way a person would. */
export class Gunner {
  readonly skill: Skill;
  readonly #rng: Rng;
  #plan: Aim | null = null;
  #plannedFor = -1;
  #queue: Candidate[] = [];
  #trial: Rehearsal | null = null;
  #best: { aim: Aim; score: number } | null = null;
  #steady = 0;

  constructor(skill: Skill, seed: number) {
    this.skill = skill;
    this.#rng = rng(seed * 7919 + 17);
  }

  reset(): void {
    this.#plan = null;
    this.#plannedFor = -1;
    this.#queue = [];
    this.#trial?.stage.world.free();
    this.#trial = null;
    this.#best = null;
    this.#steady = 0;
  }

  play(input: VirtualInput, view: GunnerView, dt: number): void {
    input.setAxis("pitch", 0);
    input.setAxis("power", 0);
    if (view.phase === "intro") {
      if (view.since > 1.6) input.tap("fire");
      return;
    }
    if (view.phase === "won" || view.phase === "lost") {
      if (view.since > 3) input.tap("fire");
      return;
    }
    if (view.phase !== "aim" || view.since < 0.25) return;
    if (this.#plannedFor !== view.shots) {
      this.reset();
      this.#plannedFor = view.shots;
      this.#choose(view);
    }
    if (this.#queue.length || this.#trial) this.#rehearse(view);
    // While still thinking, swing toward the best idea so far.
    const aim = this.#plan ?? this.#best?.aim ?? this.#queue[0];
    if (!aim) return;
    const da = aim.angle - view.angle;
    const dp = aim.power - view.power;
    // Just under full deflection: a held key speeds up, which would overshoot.
    const steer = (error: number, rate: number) => clamp(error / (rate * dt), -0.98, 0.98);
    if (Math.abs(da) > 0.02) input.setAxis("pitch", -steer(da, CONFIG.angleSpeed));
    if (Math.abs(dp) > 0.0005) input.setAxis("power", steer(dp, CONFIG.powerSpeed));
    const ready = this.#plan !== null && Math.abs(da) < 0.05 && Math.abs(dp) < 0.001;
    this.#steady = ready ? this.#steady + dt : 0;
    if (this.#steady > 0.35) input.tap("fire");
  }

  #settle(aim: Aim, view: GunnerView): void {
    const error = {
      beginner: [CONFIG.beginnerAngleError, CONFIG.beginnerPowerError],
      intermediate: [CONFIG.intermediateAngleError, CONFIG.intermediatePowerError],
      expert: [CONFIG.expertAngleError, CONFIG.expertPowerError],
    }[this.skill] as [number, number];
    this.#plan = {
      angle: clamp(aim.angle + this.#rng.normal() * error[0], view.range.minAngle, view.range.maxAngle),
      power: clamp(aim.power + this.#rng.normal() * error[1], 0, 1),
    };
  }

  /** The power that carries a stone from the release point through `to` at `angle`. */
  #reach(view: GunnerView, to: readonly [number, number], angle: number): number | null {
    const dx = to[0] - view.from[0];
    const dy = to[1] - view.from[1];
    const drop = dx * Math.tan(angle * RAD) - dy;
    if (dx <= 0 || drop <= 0) return null;
    const speed = Math.sqrt((GRAVITY * dx * dx) / (2 * Math.cos(angle * RAD) ** 2 * drop));
    const power = (speed - view.range.minSpeed) / (view.range.maxSpeed - view.range.minSpeed);
    return power >= 0 && power <= 1 ? power : null;
  }

  #choose(view: GunnerView): void {
    const standing = view.castle.blocks.map((_, i) => i).filter((i) => !knocked(view.rest[i]!, view.now[i]!));
    const obstacles = view.castle.blocks.map((p, i) => obstacleOf(i, p, view.now[i]!));
    const ledges = [...view.field.ledges, ...view.castle.ledges].map((p) => obstacleOf(-2, p, p));
    const crowns = standing.filter((i) => view.castle.blocks[i]!.crown);
    const radius = view.stone.radius ?? view.stone.half[0];
    const all = [...obstacles, ...ledges];

    if (this.skill === "beginner") {
      // Aims straight at a crown, without thinking about what holds it up.
      const target = crowns.length ? this.#rng.pick(crowns) : standing[0];
      const at: Vec3 = target === undefined ? view.castle.origin : view.now[target]!.position;
      for (const angle of [this.#rng.range(34, 48), 40, 25, 55]) {
        const power = this.#reach(view, [at[0], at[1]], angle);
        if (power !== null) return this.#settle({ angle, power }, view);
      }
      return this.#settle({ angle: 42, power: 0.5 }, view);
    }

    // What rests on each block, directly or through others.
    const above = obstacles.map((low) =>
      obstacles.filter((high) => high.index !== low.index && Math.abs(high.y - high.h - (low.y + low.h)) < 0.08 && Math.abs(high.x - low.x) < high.w + low.w - 0.02).map((o) => o.index),
    );
    const worth = (index: number): number => {
      const seen = new Set<number>();
      const walk = (i: number) => {
        for (const j of above[i]!) {
          if (seen.has(j)) continue;
          seen.add(j);
          walk(j);
        }
      };
      walk(index);
      let value = view.castle.blocks[index]!.crown ? 9 : 1;
      // Whatever shields a standing crown is worth clearing out of the way.
      for (const c of crowns) {
        if (c !== index && Math.abs(obstacles[c]!.x - obstacles[index]!.x) < 1.7 && obstacles[index]!.y + obstacles[index]!.h > obstacles[c]!.y) value += 2;
      }
      for (const j of seen) value += view.castle.blocks[j]!.crown ? 7 : 0.6;
      return value;
    };
    const value = obstacles.map((o) => (standing.includes(o.index) ? worth(o.index) : 0.2));

    const found: Candidate[] = [];
    for (const i of standing) {
      const o = obstacles[i]!;
      // A touch above the middle, where a push topples rather than slides.
      for (const lift of [0.35, -0.1]) {
        for (const angle of [22, 29, 36, 43, 50, 57]) {
          const power = this.#reach(view, [o.x, o.y + o.h * lift], angle);
          if (power === null) continue;
          const strike = firstStrike(view.from, launchVelocity(view.range, angle, power), radius, view.field.ground.height, all);
          if (strike.index < 0) continue;
          const hit = view.castle.blocks[strike.index]!;
          const punch = (strike.speed / 13) / (1 + hit.mass / 40);
          found.push({ angle, power, target: strike.index, score: value[strike.index]! * punch });
        }
      }
    }
    found.sort((a, b) => b.score - a.score || a.angle - b.angle);
    if (!found.length) return this.#settle({ angle: 42, power: 0.55 }, view);
    if (this.skill === "intermediate") return this.#settle(found[0]!, view);

    const picked: Candidate[] = [];
    for (const c of found) {
      if (picked.length >= CONFIG.expertRehearsals) break;
      if (picked.some((p) => p.target === c.target && Math.abs(p.angle - c.angle) < 14)) continue;
      picked.push(c);
    }
    this.#queue = picked;
  }

  /** Try the shortlisted shots in a copy of the world and keep the one that does most. */
  #rehearse(view: GunnerView): void {
    if (!this.#trial) {
      const aim = this.#queue.shift()!;
      const stage = buildStage(view.physics, view.field, view.castle, view.now);
      for (const lying of view.spent) addStone(stage, view.stone, lying.position, [0, 0, 0]);
      const velocity = launchVelocity(view.range, aim.angle, aim.power);
      const stoneId = addStone(stage, view.stone, view.from, velocity);
      const flight = Math.abs(view.castle.origin[0] - view.from[0]) / Math.max(4, velocity[0]);
      this.#trial = { stage, stoneId, aim, ticks: 0, limit: Math.round((flight + 1.5) * 240) };
    }
    const trial = this.#trial;
    const radius = view.stone.radius ?? view.stone.half[0];
    for (let i = 0; i < REHEARSAL_SLICE; i += 4) {
      trial.stage.world.step(4 / 240);
      dragStones(trial.stage, view.field.ground.height, radius, 4 / 240);
      trial.ticks += 4;
    }
    if (trial.ticks < trial.limit) return;
    let score = 0;
    let crownsLeft = 0;
    view.castle.blocks.forEach((p, i) => {
      const s = trial.stage.world.state(trial.stage.blocks[i]!)!;
      const down = knocked(view.rest[i]!, s);
      if (down && !knocked(view.rest[i]!, view.now[i]!)) score += p.crown ? 100 : 1;
      if (p.crown && !down) {
        crownsLeft++;
        score += Math.min(5, Math.hypot(s.position[0] - view.now[i]!.position[0], s.position[1] - view.now[i]!.position[1]) * 10);
      }
    });
    trial.stage.world.free();
    this.#trial = null;
    if (!this.#best || score > this.#best.score) this.#best = { aim: trial.aim, score };
    // A shot that takes the last crown needs no second opinion.
    if (crownsLeft === 0) this.#queue = [];
    if (!this.#queue.length) this.#settle(this.#best.aim, view);
  }
}
