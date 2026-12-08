/**
 * Police and the wanted level. Crimes add heat; whole points of heat are
 * stars (0-5). Each star brings more patrol cars, which path-find over the
 * road grid toward the player, cut straight at them once in sight, and ram.
 * Stay out of sight long enough and the heat cools off. Stop next to a cop
 * and you are busted.
 */
import { BLOCK, N } from "./city";
import type { Game } from "./game";
import { DT, forwardSpeed, pushOut, speed, type Car } from "./physics";
import { HEADING, Traffic } from "./traffic";

export interface Chase {
  /** Next junction on the route, or null when driving straight at the target. */
  via: [number, number] | null;
  replan: number;
  stuck: number;
  reversing: number;
}

export const CRIME = {
  hijack: 0.6,
  hijackSeen: 1.2,
  runOver: 1,
  hitCop: 0.8,
  wreckCop: 1.5,
} as const;

export class Police {
  heat = 0;
  /** Seconds since any cop had eyes on the player. */
  unseen = 0;
  /** Seconds the player has been pinned next to a cop. */
  pinned = 0;
  readonly chases = new Map<number, Chase>();
  seen = false;

  constructor(private readonly game: Game) {}

  get stars(): number {
    return Math.min(5, Math.floor(this.heat));
  }

  crime(amount: number) {
    this.heat = Math.min(5.99, this.heat + amount);
    this.unseen = 0;
  }

  get cops(): Car[] {
    return this.game.cars.filter((c) => c.police && c.active);
  }

  step(): void {
    const g = this.game;
    const stars = this.stars;
    const want = stars === 0 ? 0 : Math.min(6, stars + 1);
    const cops = this.cops;
    // Spawn more units as the stars go up; send them home when the heat is off.
    if (cops.length < want && g.tick % 40 === 0) {
      const free = g.cars.find((c) => c.police && !c.active);
      if (free && g.traffic.spawnNear(free, 70, 115)) {
        free.driver = "ai";
        g.traffic.plans[free.id] = null;
        this.chases.set(free.id, { via: null, replan: 0, stuck: 0, reversing: 0 });
      }
    }
    this.seen = false;
    const h = g.hero;
    for (const c of cops) {
      const d = Math.hypot(c.x - h.x, c.z - h.z);
      if (stars === 0 || c.wrecked) {
        // Back to patrol: drive off and get recycled out of sight.
        if (c.driver === "ai") {
          c.throttle = 0.4;
          c.steer = 0;
          c.handbrake = false;
        }
        if (d > 110) {
          c.active = false;
          this.chases.delete(c.id);
        }
        continue;
      }
      if (c.driver !== "ai") continue;
      if (d < 50 && this.clear(c.x, c.z, h.x, h.z)) this.seen = true;
      this.chase(c, d);
    }
    // Keep cooling below one star too, or the leftover heat (up to 0.99) never
    // goes and the next small crime brings a star straight back.
    if (this.heat > 0) {
      this.unseen = this.seen ? 0 : this.unseen + DT;
      if (this.unseen > 6) this.heat = Math.max(0, this.heat - 0.14 * DT * (this.unseen > 14 ? 2 : 1));
    }
    this.checkBusted(cops);
  }

  /** Straight line between two points clear of buildings? */
  clear(ax: number, az: number, bx: number, bz: number): boolean {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / 3);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (pushOut(this.game.city, ax + (bx - ax) * t, az + (bz - az) * t, 0.8, true)) return false;
    }
    return true;
  }

  private chase(c: Car, dist: number) {
    const g = this.game;
    const h = g.hero;
    let ch = this.chases.get(c.id);
    if (!ch) this.chases.set(c.id, (ch = { via: null, replan: 0, stuck: 0, reversing: 0 }));
    // Lead the target a little when it is moving.
    const lead = Math.min(1.2, dist / 30);
    const tx = h.x + h.vx * lead;
    const tz = h.z + h.vz * lead;
    ch.replan -= DT;
    if (ch.replan <= 0) {
      ch.replan = 0.5;
      ch.via = dist < 60 && this.clear(c.x, c.z, tx, tz) ? null : this.route(c.x, c.z, tx, tz);
    }
    let gx = tx;
    let gz = tz;
    if (ch.via) {
      [gx, gz] = ch.via;
      if (Math.hypot(gx - c.x, gz - c.z) < 8) ch.replan = 0;
    }
    let a = Math.atan2(gx - c.x, gz - c.z) - c.h;
    a = Math.atan2(Math.sin(a), Math.cos(a));
    const v = forwardSpeed(c);
    if (ch.reversing > 0) {
      ch.reversing -= DT;
      c.throttle = -1;
      c.steer = a > 0 ? 1 : -1;
      c.handbrake = false;
      return;
    }
    if (Math.abs(v) < 0.8 && dist > 6) ch.stuck += DT;
    else ch.stuck = 0;
    if (ch.stuck > 1.2) {
      ch.stuck = 0;
      ch.reversing = 0.9;
    }
    c.steer = Math.max(-1, Math.min(1, -a * 2.6));
    const sharp = Math.abs(a) > 0.7;
    // Close in hard; ease off right next to a player on foot (they make arrests, not kills).
    const close = (h.state !== "driving" || speed(h) < 4) && dist < 10;
    c.throttle = close ? (v > 2 ? -1 : 0.15) : sharp && v > 16 ? -0.4 : 1;
    c.handbrake = sharp && v > 12;
  }

  /** Next junction on the shortest road-grid route from (ax, az) toward (bx, bz). */
  private route(ax: number, az: number, bx: number, bz: number): [number, number] {
    const clamp = (v: number) => Math.max(0, Math.min(N, v));
    const si = clamp(Math.round(ax / BLOCK));
    const sj = clamp(Math.round(az / BLOCK));
    const ti = clamp(Math.round(bx / BLOCK));
    const tj = clamp(Math.round(bz / BLOCK));
    const here: [number, number] = [si * BLOCK, sj * BLOCK];
    // In the junction already, or the target is on our road: go to the target's junction axis.
    if (Math.hypot(here[0] - ax, here[1] - az) > 10) {
      // Mid-block: drive to whichever end of this road is closer to the target.
      const onX = Math.abs(az - sj * BLOCK) < Math.abs(ax - si * BLOCK);
      if (onX) {
        const i0 = Math.floor(ax / BLOCK);
        const pick = Math.abs(i0 * BLOCK - bx) + Math.abs(sj * BLOCK - bz) < Math.abs((i0 + 1) * BLOCK - bx) + Math.abs(sj * BLOCK - bz) ? i0 : i0 + 1;
        return [clamp(pick) * BLOCK, sj * BLOCK];
      }
      const j0 = Math.floor(az / BLOCK);
      const pick = Math.abs(si * BLOCK - bx) + Math.abs(j0 * BLOCK - bz) < Math.abs(si * BLOCK - bx) + Math.abs((j0 + 1) * BLOCK - bz) ? j0 : j0 + 1;
      return [si * BLOCK, clamp(pick) * BLOCK];
    }
    if (si === ti && sj === tj) return [bx, bz];
    // Manhattan grid: step along the axis with more distance left.
    const di = ti - si;
    const dj = tj - sj;
    if (Math.abs(di) >= Math.abs(dj)) return [(si + Math.sign(di)) * BLOCK, sj * BLOCK];
    return [si * BLOCK, (sj + Math.sign(dj)) * BLOCK];
  }

  private checkBusted(cops: Car[]) {
    const g = this.game;
    const h = g.hero;
    if (this.stars === 0 || h.state === "entering" || h.state === "exiting") {
      this.pinned = 0;
      return;
    }
    const slow = h.state === "foot" ? true : speed(h) < 2.5;
    const near = cops.some((c) => !c.wrecked && Math.hypot(c.x - h.x, c.z - h.z) < (h.state === "foot" ? 5.5 : 6.5));
    this.pinned = slow && near ? this.pinned + DT : Math.max(0, this.pinned - DT * 2);
    if (this.pinned > (h.state === "foot" ? 1.0 : 2.2)) {
      this.pinned = 0;
      g.busted();
    }
  }

  /** Called when the player is busted or wasted. */
  reset() {
    this.heat = 0;
    this.unseen = 0;
    for (const c of this.cops) if (c.driver === "ai") c.throttle = 0.4;
  }

  /** Blink pattern for light bars: 0 = red, 1 = blue. */
  static flash(tick: number, id: number): number {
    return Math.floor((tick + id * 7) / 9) % 2;
  }
}

export { HEADING, Traffic };
