/**
 * Effects: skid marks, impact sparks, smoke and fire from damaged and burning
 * cars, and explosion bursts. Simulated in the fixed step with their own RNG,
 * so they never change gameplay and stay deterministic.
 */
import type { Car } from "./physics";
import { DT } from "./physics";
import { Rng } from "./rng";
import { POOLS } from "./scene";

export interface Skid {
  x: number;
  z: number;
  h: number;
  tick: number;
}

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Age and lifetime, ticks. */
  age: number;
  life: number;
  size: number;
}

export class Fx {
  readonly skids: Skid[] = [];
  /** Ring index of the next skid slot. */
  skidHead = 0;
  readonly sparks: Particle[] = [];
  readonly smoke: Particle[] = [];
  private rng: Rng;
  private lastMark = new Map<Car, [number, number]>();

  constructor(seed: number) {
    this.rng = new Rng(seed ^ 0x5eed);
  }

  step(cars: readonly Car[], tick: number): void {
    const r = this.rng;
    for (const c of cars) {
      if (!c.active) {
        this.lastMark.delete(c);
        continue;
      }
      // Skids: a dash under each rear wheel every 1.1 m while sliding.
      const sliding = c.slip > 3.2 || (c.handbrake && Math.hypot(c.vx, c.vz) > 6 && !c.wrecked);
      const last = this.lastMark.get(c);
      if (sliding) {
        if (!last || Math.hypot(c.x - last[0], c.z - last[1]) > 1.1) {
          const fx = Math.sin(c.h);
          const fz = Math.cos(c.h);
          for (const side of [-0.78, 0.78]) {
            const x = c.x - fx * 1.25 + fz * side;
            const z = c.z - fz * 1.25 - fx * side;
            this.skids[this.skidHead] = { x, z, h: Math.atan2(c.vx, c.vz) || c.h, tick };
            this.skidHead = (this.skidHead + 1) % POOLS.skids;
          }
          this.lastMark.set(c, [c.x, c.z]);
        }
      } else this.lastMark.delete(c);
      // Sparks on hard hits.
      if (c.impact > 4) {
        const n = Math.min(10, Math.round(c.impact / 2));
        for (let i = 0; i < n; i++) {
          const a = r.range(0, Math.PI * 2);
          const s = r.range(3, 4 + c.impact * 0.5);
          this.spark(c.x + Math.sin(a) * 1.2, c.z + Math.cos(a) * 1.2, Math.sin(a) * s + c.vx * 0.3, r.range(3, 7), Math.cos(a) * s + c.vz * 0.3, r.int(14) + 14, 0.22);
        }
      }
      // Smoke from damaged engines, heavier as health drops; black plumes from wrecks.
      const burning = c.wrecked && tick - c.wrecked < 60 * 12;
      const rate = burning ? 0.5 : c.health < 40 ? (40 - c.health) / 120 : 0;
      if (rate && r.chance(rate)) {
        const hx = c.x + Math.sin(c.h) * (c.wrecked ? 0 : 1.2);
        const hz = c.z + Math.cos(c.h) * (c.wrecked ? 0 : 1.2);
        this.puff(hx, 1.4, hz, r.range(-0.5, 0.5), r.range(1.6, 2.6), r.range(-0.5, 0.5), r.int(40) + 70, burning ? 1.6 : 1.1);
      }
    }
    for (const list of [this.sparks, this.smoke]) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.age++;
        if (p.age >= p.life) {
          list.splice(i, 1);
          continue;
        }
        p.x += p.vx * DT;
        p.y += p.vy * DT;
        p.z += p.vz * DT;
        if (list === this.sparks) {
          p.vy -= 18 * DT;
          if (p.y < 0.1) {
            p.y = 0.1;
            p.vy *= -0.35;
            p.vx *= 0.6;
            p.vz *= 0.6;
          }
        } else {
          p.vx *= 0.98;
          p.vz *= 0.98;
        }
      }
    }
  }

  /** A fireball: a ring of sparks and a cloud of smoke. */
  explode(x: number, z: number): void {
    const r = this.rng;
    for (let i = 0; i < 26; i++) {
      const a = r.range(0, Math.PI * 2);
      const s = r.range(6, 16);
      this.spark(x, z, Math.sin(a) * s, r.range(5, 14), Math.cos(a) * s, r.int(24) + 24, 0.35);
    }
    for (let i = 0; i < 10; i++) {
      const a = r.range(0, Math.PI * 2);
      const s = r.range(1, 4);
      this.puff(x, 1, z, Math.sin(a) * s, r.range(1.5, 4), Math.cos(a) * s, r.int(40) + 60, r.range(2.2, 3.6));
    }
  }

  private spark(x: number, z: number, vx: number, vy: number, vz: number, life: number, size: number) {
    if (this.sparks.length >= POOLS.sparks) this.sparks.shift();
    this.sparks.push({ x, y: 0.8, z, vx, vy, vz, age: 0, life, size });
  }

  private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number) {
    if (this.smoke.length >= POOLS.smoke) this.smoke.shift();
    this.smoke.push({ x, y, z, vx, vy, vz, age: 0, life, size });
  }
}
