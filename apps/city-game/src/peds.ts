/**
 * Pedestrians: people strolling around the sidewalk ring of their block.
 * They scatter from speeding cars, horns, crashes and (later) gunfire, then
 * calm down and walk back to the sidewalk. A car that hits one hard enough
 * knocks them down. Far ones are recycled near the player.
 */
import { WALK, type Block } from "./city";
import type { Game } from "./game";
import { DT, pushOut, pushOutOfCar, speed } from "./physics";
import { POOLS } from "./scene";

export type PedState = "walk" | "flee" | "return" | "dead" | "gone";

export interface Ped {
  id: number;
  rig: string;
  state: PedState;
  x: number;
  z: number;
  h: number;
  vx: number;
  vz: number;
  phase: number;
  block: Block | null;
  /** Position along the block's sidewalk ring, metres, and walking direction. */
  s: number;
  dir: 1 | -1;
  pace: number;
  /** Seconds left fleeing or lying down. */
  timer: number;
  fromX: number;
  fromZ: number;
  /** Where the body came to rest (for the splat decal). */
  splat: number;
}

const RADIUS = 0.42;

function ring(b: Block) {
  const inset = WALK / 2;
  const x0 = b.outer.x0 + inset;
  const z0 = b.outer.z0 + inset;
  const x1 = b.outer.x1 - inset;
  const z1 = b.outer.z1 - inset;
  return { x0, z0, x1, z1, w: x1 - x0, d: z1 - z0, len: 2 * (x1 - x0 + z1 - z0) };
}

/** Point on a block's sidewalk ring at arc length `s`. */
export function ringPoint(b: Block, s: number): [number, number] {
  const r = ring(b);
  let t = ((s % r.len) + r.len) % r.len;
  if (t < r.w) return [r.x0 + t, r.z0];
  t -= r.w;
  if (t < r.d) return [r.x1, r.z0 + t];
  t -= r.d;
  if (t < r.w) return [r.x1 - t, r.z1];
  t -= r.w;
  return [r.x0, r.z1 - t];
}

/** Closest arc length on the ring to (x, z). */
function nearestS(b: Block, x: number, z: number): number {
  const r = ring(b);
  const cx = Math.max(r.x0, Math.min(x, r.x1));
  const cz = Math.max(r.z0, Math.min(z, r.z1));
  const dl = [Math.abs(cz - r.z0), Math.abs(cx - r.x1), Math.abs(cz - r.z1), Math.abs(cx - r.x0)];
  const k = dl.indexOf(Math.min(...dl));
  if (k === 0) return cx - r.x0;
  if (k === 1) return r.w + (cz - r.z0);
  if (k === 2) return r.w + r.d + (r.x1 - cx);
  return 2 * r.w + r.d + (r.z1 - cz);
}

export class Peds {
  readonly list: Ped[] = [];
  target = 44;
  /** Knock-downs this run (wanted level and score hook). */
  hits = 0;

  constructor(private readonly game: Game) {
    for (let i = 0; i < POOLS.peds; i++)
      this.list.push({
        id: i,
        rig: `ped${i}`,
        state: "gone",
        x: 0,
        z: 0,
        h: 0,
        vx: 0,
        vz: 0,
        phase: 0,
        block: null,
        s: 0,
        dir: 1,
        pace: 1.5,
        timer: 0,
        fromX: 0,
        fromZ: 0,
        splat: -1,
      });
  }

  /** Make every ped within `r` metres of (x, z) run away from it. */
  scare(x: number, z: number, r: number, seconds = 3) {
    for (const p of this.list) {
      if (p.state === "gone" || p.state === "dead") continue;
      if (Math.hypot(p.x - x, p.z - z) > r) continue;
      p.state = "flee";
      p.timer = Math.max(p.timer, seconds + this.game.rng.range(0, 1.5));
      p.fromX = x;
      p.fromZ = z;
    }
  }

  /** A ped stepping out of a car (a hijacked driver): runs from the player. */
  eject(x: number, z: number): Ped | null {
    const p = this.list.find((q) => q.state === "gone");
    if (!p) return null;
    const g = this.game;
    p.block = g.city.blocks.reduce((best, b) => (dist(b, x, z) < dist(best, x, z) ? b : best));
    Object.assign(p, { x, z, vx: 0, vz: 0, state: "flee", timer: 5, fromX: g.hero.x, fromZ: g.hero.z, pace: g.rng.range(1.3, 1.8) });
    p.s = nearestS(p.block, x, z);
    return p;
  }

  step(): void {
    const g = this.game;
    for (const p of this.list) {
      if (p.state === "gone") continue;
      if (p.state === "dead") {
        p.timer -= DT;
        p.x += p.vx * DT;
        p.z += p.vz * DT;
        p.vx *= Math.exp(-6 * DT);
        p.vz *= Math.exp(-6 * DT);
        if (p.timer <= 0) p.state = "gone";
        continue;
      }
      this.move(p);
      this.hitByCars(p);
    }
    this.scareFromTraffic();
    this.recycle();
  }

  private move(p: Ped) {
    const g = this.game;
    let tx: number;
    let tz: number;
    let run = p.pace;
    if (p.state === "walk" && p.block) {
      // A car parked on the sidewalk is in the way: turn round instead of walking through it.
      const [ax, az] = ringPoint(p.block, p.s + p.dir * 1.2);
      if (this.carAt(ax, az)) {
        p.dir = p.dir === 1 ? -1 : 1;
        p.vx = p.vz = 0;
        return;
      }
      p.s += p.dir * p.pace * DT;
      [tx, tz] = ringPoint(p.block, p.s + p.dir * 1.5);
    } else if (p.state === "flee") {
      const dx = p.x - p.fromX;
      const dz = p.z - p.fromZ;
      const d = Math.hypot(dx, dz) || 1;
      tx = p.x + (dx / d) * 4;
      tz = p.z + (dz / d) * 4;
      run = 6.2;
      p.timer -= DT;
      if (p.timer <= 0) p.state = "return";
    } else {
      // Walk back to the nearest point of the sidewalk ring.
      if (!p.block) {
        p.state = "gone";
        return;
      }
      p.s = nearestS(p.block, p.x, p.z);
      [tx, tz] = ringPoint(p.block, p.s);
      if (Math.hypot(tx - p.x, tz - p.z) < 0.8) p.state = "walk";
    }
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = Math.hypot(dx, dz);
    const k = 1 - Math.exp(-10 * DT);
    const wx = d > 0.05 ? (dx / d) * run : 0;
    const wz = d > 0.05 ? (dz / d) * run : 0;
    p.vx += (wx - p.vx) * k;
    p.vz += (wz - p.vz) * k;
    if (p.state === "walk") {
      // Walkers stay glued to the ring; others move freely.
      const [rx, rz] = ringPoint(p.block!, p.s);
      p.x += (rx - p.x) * 0.2;
      p.z += (rz - p.z) * 0.2;
    } else {
      p.x += p.vx * DT;
      p.z += p.vz * DT;
      const hit = pushOut(g.city, p.x, p.z, RADIUS);
      if (hit) {
        p.x += hit.nx * hit.d;
        p.z += hit.nz * hit.d;
        // Slide along walls instead of running into them.
        if (p.state === "flee") {
          p.fromX = p.x - hit.nz * 5 - hit.nx * 2;
          p.fromZ = p.z + hit.nx * 5 - hit.nz * 2;
        }
      }
    }
    if (speed(p) > 0.2) {
      const target = Math.atan2(p.vx, p.vz);
      let a = target - p.h;
      a = Math.atan2(Math.sin(a), Math.cos(a));
      p.h += a * Math.min(1, 12 * DT);
    }
    p.phase += speed(p) * DT * 2.4;
  }

  /** Whether an active car's body covers (x, z). */
  private carAt(x: number, z: number): boolean {
    for (const c of this.game.cars) {
      if (!c.active || Math.abs(c.x - x) > 4 || Math.abs(c.z - z) > 4) continue;
      if (pushOutOfCar(c, x, z, RADIUS * 0.5)) return true;
    }
    return false;
  }

  private hitByCars(p: Ped) {
    const g = this.game;
    for (const c of g.cars) {
      if (!c.active) continue;
      if (Math.abs(c.x - p.x) > 4 || Math.abs(c.z - p.z) > 4) continue;
      const hit = pushOutOfCar(c, p.x, p.z, RADIUS);
      if (!hit) continue;
      const v = speed(c);
      if (v > 4.5) {
        p.state = "dead";
        p.timer = 9;
        p.vx = c.vx * 0.8 + hit.nx * 3;
        p.vz = c.vz * 0.8 + hit.nz * 3;
        p.splat = g.tick;
        this.hits++;
        g.events.push({ type: "splat", x: p.x, z: p.z, by: c === g.hero.car ? "player" : c.police ? "police" : "traffic" });
        this.scare(p.x, p.z, 14, 4);
        return;
      }
      p.x += hit.nx * hit.d;
      p.z += hit.nz * hit.d;
    }
  }

  /** Fast cars coming at people make them jump out of the way. */
  private scareFromTraffic() {
    const g = this.game;
    if (g.tick % 6 !== 0) return;
    const c = g.hero.car;
    if (!c || speed(c) < 9) return;
    const fx = c.vx / speed(c);
    const fz = c.vz / speed(c);
    for (const p of this.list) {
      if (p.state !== "walk" && p.state !== "return") continue;
      const px = p.x - c.x;
      const pz = p.z - c.z;
      const f = px * fx + pz * fz;
      const l = Math.abs(px * -fz + pz * fx);
      if (f > 0 && f < 9 + speed(c) * 0.5 && l < 4) {
        p.state = "flee";
        p.timer = 2 + g.rng.range(0, 1);
        // Dive sideways, away from the car's path.
        const side = px * -fz + pz * fx > 0 ? 1 : -1;
        p.fromX = p.x - -fz * side * 5 - fx * 2;
        p.fromZ = p.z - fx * side * 5 - fz * 2;
      }
    }
  }

  private recycle() {
    const g = this.game;
    const hx = g.hero.x;
    const hz = g.hero.z;
    let live = 0;
    for (const p of this.list) {
      if (p.state === "gone") continue;
      if (Math.hypot(p.x - hx, p.z - hz) > 120 && p.state !== "dead") {
        p.state = "gone";
        continue;
      }
      live++;
    }
    if (live >= this.target || g.tick % 5 !== 0) return;
    const p = this.list.find((q) => q.state === "gone" && (q.splat < 0 || g.tick - q.splat > 60 * 12));
    if (p) this.spawnNear(p, g.tick < 2 ? 0 : 55, 110);
  }

  spawnNear(p: Ped, min: number, max: number): boolean {
    const g = this.game;
    const rng = g.rng;
    for (let attempt = 0; attempt < 10; attempt++) {
      const b = rng.pick(g.city.blocks);
      const s = rng.range(0, 400);
      const [x, z] = ringPoint(b, s);
      const d = Math.hypot(x - g.hero.x, z - g.hero.z);
      if (d < min || d > max) continue;
      Object.assign(p, { block: b, s, x, z, vx: 0, vz: 0, state: "walk", dir: rng.chance(0.5) ? 1 : -1, pace: rng.range(1.2, 1.9), timer: 0, splat: -1 });
      return true;
    }
    return false;
  }
}

function dist(b: Block, x: number, z: number) {
  return Math.hypot((b.outer.x0 + b.outer.x1) / 2 - x, (b.outer.z0 + b.outer.z1) / 2 - z);
}
