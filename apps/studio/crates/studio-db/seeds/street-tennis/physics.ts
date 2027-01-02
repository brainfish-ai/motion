// The ball and the racket.
//
// A shot is aimed by solving for the ball's launch velocity and spin with the
// live world's own prediction, then the racket that would produce it is found
// by inverting the grip-slip impact model (H. Brody, Am. J. Phys. 52, 981,
// 1984; R. Cross, Am. J. Phys. 70, 1093, 2002). Mistiming rotates that racket
// face and slows the swing, and the forward impact decides what really happens,
// so racket face velocity and angle set speed, direction and spin.
//
// Ball constants: ITF Rules of Tennis (56.0 to 59.4 g, 6.54 to 6.86 cm).
// Moment of inertia 0.55 m r^2 for a pressurised felt ball (H. Brody,
// R. Cross and C. Lindsey, The Physics and Technology of Tennis, 2002).
// Drag and lift use the wind tunnel fits built into the engine.

import type { PhysicsWorld } from "@motion-sdk/core/physics";
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from "@motion-sdk/game";

import { COURT, netHeightAt } from "./court";

export const BALL = { radius: 0.0335, mass: 0.0577, inertiaFactor: 0.55, spinDecay: 0.05 };

export const STRINGS = { restitution: 0.45, friction: 0.48, tangentialRestitution: 0.25 };

export function addBall(world: PhysicsWorld, body?: { mass?: number; restitution?: number }): number {
  return world.sphere(BALL.radius, {
    kind: "dynamic",
    mass: body?.mass ?? BALL.mass,
    inertiaFactor: BALL.inertiaFactor,
    spinDecay: BALL.spinDecay,
    drag: "tennis",
    lift: "tennis",
    position: [0, 1, 12],
    material: { restitution: body?.restitution ?? 0.75 },
  });
}

/** The first thing a launch does: where it lands and how high it crosses the net. */
export interface Flight {
  landing: Vec3 | null;
  /** Height above the net cord where the ball crosses, or null if the net stops it. */
  clearance: number | null;
  time: number;
}

export function flight(world: PhysicsWorld, ball: number, from: Vec3, velocity: Vec3, spin: Vec3): Flight {
  const p = world.predict(ball, { position: from, velocity, spin, maxTime: 4, maxBounces: 1, sampleEvery: 4 });
  let clearance: number | null = null;
  const bounce = p.contacts.find((c) => c.surface === "plane");
  const netted = p.contacts.some((c) => (c.surface === "net" || c.surface === "netCord") && (!bounce || c.time < bounce.time));
  for (let i = 1; i < p.samples.length && !netted; i++) {
    const a = p.samples[i - 1]!.position;
    const b = p.samples[i]!.position;
    if ((a[2] > 0) !== (b[2] > 0) || b[2] === 0) {
      const t = a[2] / (a[2] - b[2] || 1);
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      clearance = y - netHeightAt(x) - BALL.radius;
      break;
    }
  }
  return { landing: bounce ? bounce.point : null, clearance, time: bounce ? bounce.time : 4 };
}

export type ShotKind = "flat" | "topspin" | "slice" | "lob" | "serve" | "kick";

export interface ShotSpec {
  kind: ShotKind;
  /** Where the first bounce should be, [x, z]. */
  target: [number, number];
  speed: number;
  /** rad/s, positive is topspin. */
  topspin: number;
  /** rad/s about the vertical. */
  sidespin: number;
}

export interface Launch {
  velocity: Vec3;
  spin: Vec3;
}

const launchVector = (speed: number, elevation: number, azimuth: number): Vec3 => [
  speed * Math.cos(elevation) * Math.sin(azimuth),
  speed * Math.sin(elevation),
  speed * Math.cos(elevation) * Math.cos(azimuth),
];

const spinFor = (velocity: Vec3, topspin: number, sidespin: number): Vec3 => {
  const ahead = normalize([velocity[0], 0, velocity[2]]);
  const axis = cross([0, 1, 0], ahead);
  return [axis[0] * topspin, sidespin, axis[2] * topspin];
};

/**
 * Shoot at the target: adjust azimuth and elevation (speed for a lob) until the
 * predicted bounce lands there, slowing down if the ball would catch the net.
 */
export function solveShot(world: PhysicsWorld, ball: number, from: Vec3, spec: ShotSpec): Launch {
  const [tx, tz] = spec.target;
  const dx = tx - from[0];
  const dz = tz - from[2];
  const want = Math.hypot(dx, dz);
  const serve = spec.kind === "serve" || spec.kind === "kick";
  const margin = serve ? 0.08 : spec.kind === "slice" ? 0.14 : 0.24;
  const lob = spec.kind === "lob";
  let speed = spec.speed;
  let best: Launch = { velocity: [0, 0, 0], spin: [0, 0, 0] };
  let bestScore = Infinity;
  let short = true;
  for (let attempt = 0; attempt < 7; attempt++) {
    let azimuth = Math.atan2(dx, dz);
    let x = lob ? Math.sqrt(9.81 * want) * 1.15 : serve ? -0.06 : 0.12;
    // The highest value that the net has stopped: never search below it.
    let floor = -Infinity;
    let previous: { x: number; miss: number } | null = null;
    for (let i = 0; i < 12; i++) {
      const elevation = lob ? 0.78 : x;
      const velocity = launchVector(lob ? x : speed, elevation, azimuth);
      const launch = { velocity, spin: spinFor(velocity, spec.topspin, spec.sidespin) };
      const result = flight(world, ball, from, launch.velocity, launch.spin);
      if (result.clearance === null || !result.landing) {
        floor = Math.max(floor, x);
        x += lob ? 1.5 : 0.07;
        previous = null;
        continue;
      }
      const land = result.landing;
      const miss = Math.hypot(land[0] - from[0], land[2] - from[2]) - want;
      const error = Math.hypot(land[0] - tx, land[2] - tz);
      const score = error + Math.max(0, margin - result.clearance) * 20;
      if (score < bestScore) {
        bestScore = score;
        best = launch;
        short = miss < -0.6;
      }
      azimuth += Math.atan2(dx, dz) - Math.atan2(land[0] - from[0], land[2] - from[2]);
      if (error < 0.2 && result.clearance > margin) return launch;
      let next = x - miss * (lob ? 0.4 : serve ? 0.006 : 0.012);
      if (previous && Math.abs(miss - previous.miss) > 1e-4) next = x - (miss * (x - previous.x)) / (miss - previous.miss);
      const limit = lob ? 3 : 0.08;
      next = Math.max(x - limit, Math.min(x + limit, next));
      if (next <= floor) next = (x + floor) / 2;
      previous = { x, miss };
      x = lob ? Math.max(4, Math.min(34, next)) : Math.max(-0.22, Math.min(0.7, next));
    }
    // Out of range needs more pace; too close to the net needs more arc, so less.
    if (bestScore < 0.6) break;
    speed *= short ? 1.14 : 0.88;
  }
  return best;
}

export interface Racket {
  /** Face normal, unit length. */
  normal: Vec3;
  /** Velocity of the string bed at the ball. */
  velocity: Vec3;
}

/** The racket that turns the incoming ball into `out`. */
export function racketFor(velocity: Vec3, spin: Vec3, out: Launch): Racket {
  const m = BALL.mass;
  const r = BALL.radius;
  const a = BALL.inertiaFactor;
  const impulse = scale(sub(out.velocity, velocity), m);
  const turn = sub(out.spin, spin);
  // The friction impulse that makes the wanted spin change is a·m·r·(n × Δω).
  let normal = normalize(impulse);
  for (let i = 0; i < 12; i++) normal = normalize(sub(impulse, scale(cross(normal, turn), a * m * r)));
  const jn = Math.max(1e-6, dot(impulse, normal));
  let jt = sub(impulse, scale(normal, jn));
  const limit = STRINGS.friction * jn * 0.98;
  if (length(jt) > limit) jt = scale(normalize(jt), limit);
  const closing = jn / ((1 + STRINGS.restitution) * m);
  const vn = dot(velocity, normal) + closing;
  const slip = scale(jt, -(1 + 1 / a) / ((1 + STRINGS.tangentialRestitution) * m));
  const tangent = sub(velocity, scale(normal, dot(velocity, normal)));
  const surface = add(tangent, cross(spin, scale(normal, -r)));
  return { normal, velocity: add(scale(normal, vn), sub(surface, slip)) };
}

/** Rotate `v` about a unit `axis`. */
function turnAbout(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
}

/**
 * A mistimed swing: the face is still opening or closing (yaw follows early or
 * late), and the stroke has lost speed.
 */
export function mistime(racket: Racket, error: number, wobble: number): Racket {
  const yaw = error * 0.9;
  const tilt = wobble * Math.min(0.14, Math.abs(error) * 0.9);
  const side = normalize(cross([0, 1, 0], racket.normal));
  const normal = turnAbout(turnAbout(racket.normal, [0, 1, 0], yaw), side, tilt);
  const loss = 1 - Math.min(0.3, Math.abs(error) * 1.4);
  return { normal, velocity: scale(turnAbout(racket.velocity, [0, 1, 0], yaw), loss) };
}

export const rpm = (spin: Vec3): number => Math.round((length(spin) * 60) / (2 * Math.PI));
export const kmh = (velocity: Vec3): number => Math.round(length(velocity) * 3.6);

export const inBounds = (p: Vec3): boolean =>
  Math.abs(p[0]) < COURT.fenceX + 2 && Math.abs(p[2]) < COURT.fenceZ + 2 && p[1] < 40;
