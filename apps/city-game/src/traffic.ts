/**
 * Traffic: AI drivers on a lane graph. Every road is two lanes (right-hand
 * traffic); at each junction a driver picks straight, left or right from a
 * seeded RNG, follows a few waypoints through the junction and carries on.
 * Drivers brake for whatever is ahead of them (cars, people, the player),
 * push through when wedged for too long, and back out when stuck on a wall.
 * Cars far from the player are recycled ahead of it, so the city always
 * looks busy around the camera.
 */
import { BLOCK, LANE, N, ROAD } from "./city";
import type { Game } from "./game";
import { forwardSpeed, speed, type Car } from "./physics";

/** east, south, west, north */
const DIRS: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
export const HEADING = [Math.PI / 2, 0, -Math.PI / 2, Math.PI];

export interface Plan {
  dir: number;
  /** Junction the car is heading to. */
  ti: number;
  tj: number;
  wps: [number, number][];
  cruise: number;
  stuck: number;
  wedged: number;
  reversing: number;
  /** Seconds of panic (after a crash or gunfire): drive faster, ignore others. */
  panic: number;
}

export class Traffic {
  readonly plans: (Plan | null)[] = [];
  target = 30;

  constructor(private readonly game: Game) {
    for (let i = 0; i < game.cars.length; i++) this.plans.push(null);
  }

  private inBounds(i: number, j: number) {
    return i >= 0 && j >= 0 && i <= N && j <= N;
  }

  /** Right-hand lane offset for a direction: the driver's right side. */
  static lane(dir: number, i: number, j: number, along: number): [number, number] {
    const [dx, dz] = DIRS[dir];
    // Driver's right for heading h is (-cos h, sin h).
    const h = HEADING[dir];
    const rx = -Math.cos(h);
    const rz = Math.sin(h);
    return [i * BLOCK + dx * along + rx * LANE, j * BLOCK + dz * along + rz * LANE];
  }

  /** Start car `c` driving along `dir` from junction (i, j), `along` metres in. */
  spawn(c: Car, dir: number, i: number, j: number, along: number, v = 8): void {
    const [x, z] = Traffic.lane(dir, i, j, along);
    const h = HEADING[dir];
    Object.assign(c, { x, z, h, vx: Math.sin(h) * v, vz: Math.cos(h) * v, w: 0, active: true, driver: "ai", health: 100, wrecked: 0, handbrake: false });
    const [dx, dz] = DIRS[dir];
    const plan: Plan = {
      dir,
      ti: i + dx,
      tj: j + dz,
      wps: [],
      cruise: this.game.rng.range(9, 13),
      stuck: 0,
      wedged: 0,
      reversing: 0,
      panic: 0,
    };
    plan.wps.push(Traffic.lane(dir, plan.ti, plan.tj, -(ROAD / 2 + 2)));
    this.plans[c.id] = plan;
  }

  /** Pick the next road at the junction just reached and queue the waypoints through it. */
  private turn(p: Plan) {
    const rng = this.game.rng;
    const options: number[] = [];
    for (let d = 0; d < 4; d++) {
      if (d === (p.dir + 2) % 4) continue;
      const [dx, dz] = DIRS[d];
      if (!this.inBounds(p.ti + dx, p.tj + dz)) continue;
      options.push(d);
      if (d === p.dir) options.push(d, d); // straight on is likelier
    }
    const nd = options.length ? rng.pick(options) : (p.dir + 2) % 4;
    const out = Traffic.lane(nd, p.ti, p.tj, ROAD / 2 + 2);
    if (nd !== p.dir) {
      // The corner where the two lanes cross, pulled toward the exit for a smooth arc.
      const a = Traffic.lane(p.dir, p.ti, p.tj, 0);
      const b = Traffic.lane(nd, p.ti, p.tj, 0);
      const [dx, dz] = DIRS[p.dir];
      const corner: [number, number] = dx !== 0 ? [b[0], a[1]] : [a[0], b[1]];
      const mid: [number, number] = [(corner[0] * 2 + out[0]) / 3, (corner[1] * 2 + out[1]) / 3];
      p.wps.push(mid);
    }
    p.wps.push(out);
    const [dx, dz] = DIRS[nd];
    p.dir = nd;
    p.ti += dx;
    p.tj += dz;
    p.wps.push(Traffic.lane(nd, p.ti, p.tj, -(ROAD / 2 + 2)));
  }

  step(dt: number): void {
    const g = this.game;
    for (const c of g.cars) {
      const p = this.plans[c.id];
      if (!c.active || c.driver !== "ai" || !p) continue;
      this.drive(c, p, dt);
    }
    this.recycle();
  }

  private drive(c: Car, p: Plan, dt: number) {
    if (c.wrecked) {
      c.throttle = 0;
      c.handbrake = true;
      return;
    }
    p.panic = Math.max(0, p.panic - dt);
    let [tx, tz] = p.wps[0];
    let dx = tx - c.x;
    let dz = tz - c.z;
    const fx = Math.sin(c.h);
    const fz = Math.cos(c.h);
    // Reached (or passed) the waypoint: next one; at a junction entry, choose a road.
    if (Math.hypot(dx, dz) < 3.5 || (dx * fx + dz * fz < 0 && Math.hypot(dx, dz) < 9)) {
      p.wps.shift();
      if (p.wps.length === 0) this.turn(p);
      [tx, tz] = p.wps[0];
      dx = tx - c.x;
      dz = tz - c.z;
    }
    let a = Math.atan2(dx, dz) - c.h;
    a = Math.atan2(Math.sin(a), Math.cos(a));
    const v = forwardSpeed(c);
    const turning = p.wps.length > 1 || Math.abs(a) > 0.35;
    let want = (turning ? 6.5 : p.cruise) * (p.panic > 0 ? 1.8 : 1);
    const gap = p.panic > 0 ? Infinity : this.gapAhead(c);
    if (gap < Infinity) want = Math.min(want, Math.max(0, (gap - 4.5) * 0.9));
    if (p.reversing > 0) {
      p.reversing -= dt;
      c.throttle = -0.7;
      c.steer = a > 0 ? 1 : -1;
      c.handbrake = false;
      return;
    }
    // Wedged behind something for a while: nudge through anyway.
    if (want < 0.5) p.wedged += dt;
    else p.wedged = Math.max(0, p.wedged - dt);
    if (p.wedged > 4) {
      want = 4;
      if (p.wedged > 6) p.wedged = 0;
    }
    // Pressing on but not moving: stuck on a wall, back out.
    if (want > 3 && Math.abs(v) < 0.6) p.stuck += dt;
    else p.stuck = 0;
    if (p.stuck > 1.6) {
      p.stuck = 0;
      p.reversing = 1.1;
    }
    c.steer = Math.max(-1, Math.min(1, -a * 2.4));
    c.throttle = v < want - 0.5 ? (want - v > 4 ? 1 : 0.55) : v > want + 1 ? -1 : 0.08;
    c.handbrake = false;
  }

  /** Distance to the nearest obstacle in this car's lane ahead, or Infinity. */
  private gapAhead(c: Car): number {
    const g = this.game;
    const fx = Math.sin(c.h);
    const fz = Math.cos(c.h);
    const look = 6 + speed(c) * 1.1;
    let best = Infinity;
    const test = (x: number, z: number, half: number) => {
      const px = x - c.x;
      const pz = z - c.z;
      const f = px * fx + pz * fz;
      if (f <= 0.5 || f > look) return;
      const l = Math.abs(px * -fz + pz * fx);
      if (l < half && f < best) best = f;
    };
    for (const o of g.cars) if (o !== c && o.active) test(o.x, o.z, 2.3);
    for (const ped of g.peds.list) if (ped.state !== "gone" && ped.state !== "dead") test(ped.x, ped.z, 1.7);
    if (g.hero.state !== "driving") test(g.hero.x, g.hero.z, 1.7);
    return best;
  }

  /** Keep about `target` AI cars near the player; recycle far ones ahead of it. */
  private recycle() {
    const g = this.game;
    const hx = g.hero.x;
    const hz = g.hero.z;
    let live = 0;
    for (const c of g.cars) {
      if (!c.active || c.police) continue;
      const d = Math.hypot(c.x - hx, c.z - hz);
      if (d > 125 && c !== g.hero.car) {
        c.active = false;
        this.plans[c.id] = null;
        continue;
      }
      if (c.driver === "ai") live++;
    }
    if (live >= this.target || g.tick % 7 !== 0) return;
    const free = g.cars.find((c) => !c.active && !c.police);
    if (free) this.spawnNear(free, 72, 118);
  }

  /** Spawn `c` on a random lane between `min` and `max` metres from the player. */
  spawnNear(c: Car, min: number, max: number): boolean {
    const g = this.game;
    const rng = g.rng;
    for (let attempt = 0; attempt < 12; attempt++) {
      const i = rng.int(N + 1);
      const j = rng.int(N + 1);
      const dir = rng.int(4);
      const [dx, dz] = DIRS[dir];
      if (!this.inBounds(i + dx, j + dz)) continue;
      const along = rng.range(ROAD / 2 + 4, BLOCK - ROAD / 2 - 4);
      const [x, z] = Traffic.lane(dir, i, j, along);
      const d = Math.hypot(x - g.hero.x, z - g.hero.z);
      if (d < min || d > max) continue;
      if (g.cars.some((o) => o.active && Math.hypot(o.x - x, o.z - z) < 9)) continue;
      this.spawn(c, dir, i, j, along, rng.range(5, 10));
      return true;
    }
    return false;
  }

  /** Scare a driver: speed off for a few seconds. */
  panic(c: Car, seconds = 4) {
    const p = this.plans[c.id];
    if (p) p.panic = Math.max(p.panic, seconds);
  }
}
