// Reading the ball and playing it. The opponent and the agent that can play
// your side use the same brain and the same controls, so neither can do
// anything you cannot: run, and press a shot in time.

import type { Prediction } from "@motion-sdk/core/physics";
import { clamp, type Rng, type Vec3 } from "@motion-sdk/game";

import { COURT, halfSign, type Side } from "./court";
import type { Skill } from "./config";


export interface Intercept {
  /** Game time when the ball is at `position`. */
  time: number;
  position: Vec3;
  velocity: Vec3;
  spin: Vec3;
  forehand: boolean;
  volley: boolean;
  /** Where to stand to play it. */
  spot: [number, number];
}

/** A predicted ball path that started at game time `start`. */
export interface BallPath extends Prediction {
  start: number;
  /** Floor bounces already taken before `start`. */
  bounces: number;
}

export interface InterceptOptions {
  from: [number, number];
  speed: number;
  now: number;
  /** Serves must bounce before they are returned. */
  mustBounce: boolean;
}

/** Racket side: +1 when world +x is on the player's forehand. */
export const forehandSign = (side: Side): number => (side === "near" ? 1 : -1);

/** The best moment on the predicted path to hit the ball from `side`. */
export function findIntercept(path: BallPath, side: Side, o: InterceptOptions): Intercept | null {
  const half = halfSign(side);
  const floor = path.contacts.filter((c) => c.surface === "plane").map((c) => c.time);
  let best: Intercept | null = null;
  let bestScore = Infinity;
  for (const sample of path.samples) {
    const time = path.start + sample.time;
    if (time < o.now + 0.05) continue;
    const bounced = path.bounces + floor.filter((t) => t <= sample.time).length;
    if (bounced >= 2) break;
    const [x, y, z] = sample.position;
    const depth = z * half;
    if (depth < 0.5 || y < 0.35 || y > 2.5) continue;
    const volley = bounced === 0;
    // Volleys only from inside the service line, and never on a serve.
    if (volley && (o.mustBounce || depth > 6 || o.from[1] * half > 6.5)) continue;
    // Forehand unless the ball is clearly on the other side.
    const forehand = (x - o.from[0]) * forehandSign(side) > -0.35;
    const reachSide = forehandSign(side) * (forehand ? 1 : -1);
    const spot: [number, number] = [
      clamp(x - reachSide * 0.82, -8, 8),
      half * clamp(depth + 0.38, 0.9, COURT.halfLength + 4),
    ];
    const run = Math.hypot(spot[0] - o.from[0], spot[1] - o.from[1]);
    const can = o.speed * Math.max(0, time - o.now - 0.12) + 0.35;
    const late = Math.max(0, run - can);
    const height = volley ? Math.abs(y - 1.35) : Math.abs(y - 0.95);
    const deep = Math.max(0, depth - COURT.halfLength - 1.2);
    const score = late * 6 + height * 1.1 + deep * 0.4 + (time - o.now) * 0.25 + (volley ? -0.1 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { time, position: sample.position, velocity: sample.velocity, spin: sample.spin, forehand, volley, spot };
    }
  }
  return best;
}

export interface Aim {
  /** -1 toward -x, +1 toward +x. */
  x: number;
  /** -1 short, +1 deep. */
  depth: number;
}

/** The shot buttons; the agent and the opponent press the same ones you do. */
export type Button = "flat" | "topspin" | "slice" | "lob";

export interface Intent {
  /** Movement, -1 to 1: +x right of the near camera, +z toward it. */
  x: number;
  z: number;
  press: Button | null;
  aim: Aim;
}

export interface BrainView {
  now: number;
  me: { x: number; z: number; swinging: boolean };
  opponent: { x: number; z: number };
  /** The ball is on its way to this side. */
  incoming: boolean;
  /** Game time the opponent last struck it. */
  hitAt: number;
  mustBounce: boolean;
  path: BallPath;
  windup: number;
}

const idle: Intent = { x: 0, z: 0, press: null, aim: { x: 0, depth: 0 } };

export class Brain {
  readonly side: Side;
  skill: Skill;
  intercept: Intercept | null = null;
  readonly #rng: Rng;
  #plan = { at: -1, press: 0, shot: "topspin" as Button, aim: { x: 0, depth: 0.3 } as Aim };
  #seen = -1;
  #jitter = 0;

  constructor(side: Side, skill: Skill, rng: Rng) {
    this.side = side;
    this.skill = skill;
    this.#rng = rng;
  }

  reset(): void {
    this.intercept = null;
    this.#seen = -1;
  }

  think(view: BrainView): Intent {
    const half = halfSign(this.side);
    const skill = this.skill;
    if (!view.incoming) {
      this.intercept = null;
      // Recover toward the middle of the angles the opponent can hit.
      const deep = view.me.z * half < 5 ? 2.6 : COURT.halfLength + 0.6;
      return { ...idle, ...this.#toward(view.me, [view.opponent.x * -0.12, half * deep]) };
    }
    if (view.now - view.hitAt < skill.reaction) return idle;

    if (this.#seen !== view.hitAt) {
      this.#seen = view.hitAt;
      this.#plan.at = -1;
      this.#jitter = this.#rng.normal() * skill.timing;
    }
    if (!view.me.swinging && (this.#plan.at < 0 || view.now - this.#plan.at > 0.18)) {
      const found = findIntercept(view.path, this.side, {
        from: [view.me.x, view.me.z],
        speed: skill.speed,
        now: view.now,
        mustBounce: view.mustBounce,
      });
      if (found) {
        if (!this.intercept || Math.abs(found.time - this.intercept.time) > 0.25) this.#choose(view, found);
        this.intercept = found;
        this.#plan.at = view.now;
      }
    }
    const target = this.intercept;
    if (!target) return idle;
    const press = !view.me.swinging && view.now >= target.time - view.windup + this.#jitter && view.now <= target.time;
    const move = view.me.swinging ? { x: 0, z: 0 } : this.#toward(view.me, target.spot);
    return { ...move, press: press ? this.#plan.shot : null, aim: this.#plan.aim };
  }

  /** Shot and placement, decided as the ball comes in. */
  #choose(view: BrainView, hit: Intercept): void {
    const half = halfSign(this.side);
    const r = this.#rng;
    const atNet = view.opponent.z * -half < 5;
    const y = hit.position[1];
    let shot: Button = r.next() < 0.6 ? "topspin" : "flat";
    if (atNet) shot = r.next() < 0.45 ? "lob" : "topspin";
    else if (y < 0.65) shot = r.next() < 0.6 ? "slice" : "topspin";
    else if (hit.volley || y > 1.6) shot = "flat";
    else if (r.next() < 0.12) shot = "slice";
    const open = view.opponent.x > 0.3 ? -1 : view.opponent.x < -0.3 ? 1 : r.next() < 0.5 ? -1 : 1;
    const side = r.next() < 0.2 ? -open : open;
    const dropIt = shot === "slice" && view.opponent.z * -half > COURT.halfLength && r.next() < 0.35 * this.skill.boldness;
    this.#plan.shot = shot;
    // Now and then, a short wide angle that drags the opponent off the court.
    const angle = !dropIt && shot === "topspin" && r.next() < 0.3 * this.skill.boldness;
    this.#plan.aim = {
      x: clamp(side * this.skill.boldness * (angle ? 1.15 : 0.6 + r.next() * 0.45), -1, 1),
      depth: dropIt ? -1 : angle ? -0.55 : clamp(0.25 + r.normal() * 0.35, -0.3, 0.9),
    };
  }

  #toward(me: { x: number; z: number }, spot: [number, number]): { x: number; z: number } {
    const dx = spot[0] - me.x;
    const dz = spot[1] - me.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.08) return { x: 0, z: 0 };
    const k = Math.min(1, d / 0.45) / d;
    return { x: dx * k, z: dz * k };
  }
}
