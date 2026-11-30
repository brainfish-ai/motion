/**
 * Arcade car physics and circle-vs-rectangle collision. Cars are two circles
 * (front and rear axle), people one circle; buildings are axis-aligned
 * rectangles. Everything steps at a fixed 60 Hz with plain arithmetic, so a
 * run is reproducible from its seed and input log.
 */
import { solidsNear, type City } from "./city";

export const DT = 1 / 60;

export interface Car {
  id: number;
  rig: string;
  police: boolean;
  x: number;
  z: number;
  /** Heading, radians: forward is (sin h, cos h). */
  h: number;
  vx: number;
  vz: number;
  /** Yaw rate, rad/s. */
  w: number;
  /** Controls, set by the driver each tick. */
  throttle: number;
  steer: number;
  handbrake: boolean;
  health: number;
  /** Who drives: nobody (parked or abandoned), the AI or the player. */
  driver: "none" | "ai" | "player";
  /** Visual roll/pitch from cornering and braking, degrees. */
  roll: number;
  pitch: number;
  /** Last impact speed, for sparks and shake. */
  impact: number;
  /** Lateral slip speed this tick, for skid marks. */
  slip: number;
  active: boolean;
  wrecked: number;
}

export const CAR = {
  accel: 17,
  reverse: 8,
  brake: 30,
  top: 36,
  topReverse: 9,
  drag: 0.32,
  grip: 9,
  driftGrip: 1.3,
  steerRate: 2.5,
  axle: 1.25,
  radius: 1.12,
  restitution: 0.35,
};

export function makeCar(id: number, rig: string, police: boolean): Car {
  return {
    id,
    rig,
    police,
    x: 0,
    z: 0,
    h: 0,
    vx: 0,
    vz: 0,
    w: 0,
    throttle: 0,
    steer: 0,
    handbrake: false,
    health: 100,
    driver: "none",
    roll: 0,
    pitch: 0,
    impact: 0,
    slip: 0,
    active: false,
    wrecked: 0,
  };
}

export function speed(c: { vx: number; vz: number }): number {
  return Math.hypot(c.vx, c.vz);
}

/** Forward speed (negative when reversing). */
export function forwardSpeed(c: Car): number {
  return c.vx * Math.sin(c.h) + c.vz * Math.cos(c.h);
}

export function stepCar(c: Car, city: City, top = CAR.top): void {
  const fx = Math.sin(c.h);
  const fz = Math.cos(c.h);
  const rx = -Math.cos(c.h);
  const rz = Math.sin(c.h);
  let vf = c.vx * fx + c.vz * fz;
  let vl = c.vx * rx + c.vz * rz;
  const t = c.wrecked ? 0 : c.throttle;
  if (c.wrecked) c.handbrake = true;
  if (t > 0) {
    if (vf < -0.5) vf += CAR.brake * t * DT;
    else if (vf < top) vf += CAR.accel * t * (1 - (0.55 * vf) / top) * DT;
  } else if (t < 0) {
    if (vf > 0.5) vf += CAR.brake * t * DT;
    else if (vf > -CAR.topReverse) vf += CAR.reverse * t * DT;
  }
  vf -= vf * CAR.drag * DT + Math.sign(vf) * Math.min(Math.abs(vf), 0.8 * DT);
  const grip = c.handbrake ? CAR.driftGrip : CAR.grip;
  if (c.handbrake) vf *= Math.exp(-0.9 * DT);
  const vlBefore = vl;
  vl *= Math.exp(-grip * DT);
  c.slip = Math.abs(vlBefore);
  // Steering authority builds with speed and fades a little at the top end.
  const auth = Math.min(1, Math.abs(vf) / 5) / (1 + Math.abs(vf) / 45);
  const target = -c.steer * CAR.steerRate * auth * Math.sign(vf) * (c.handbrake ? 1.45 : 1);
  c.w += (target - c.w) * Math.min(1, 9 * DT);
  c.h += c.w * DT;
  c.vx = fx * vf + rx * vl;
  c.vz = fz * vf + rz * vl;
  c.x += c.vx * DT;
  c.z += c.vz * DT;
  c.roll += (Math.max(-6, Math.min(6, c.w * vf * 0.35)) - c.roll) * Math.min(1, 8 * DT);
  c.pitch += (Math.max(-4, Math.min(4, -t * 2.2)) - c.pitch) * Math.min(1, 6 * DT);
  c.impact = 0;
  collideCarWorld(c, city);
}

/** Push a circle out of the city's solids; returns the push normal and depth, or null. */
export function pushOut(city: City, x: number, z: number, r: number): { nx: number; nz: number; d: number } | null {
  let best: { nx: number; nz: number; d: number } | null = null;
  for (const s of solidsNear(city, x, z)) {
    const cx = Math.max(s.x0, Math.min(x, s.x1));
    const cz = Math.max(s.z0, Math.min(z, s.z1));
    let dx = x - cx;
    let dz = z - cz;
    let dist = Math.hypot(dx, dz);
    let depth: number;
    if (dist === 0) {
      // Center inside the rectangle: leave by the nearest edge.
      const e = [x - s.x0, s.x1 - x, z - s.z0, s.z1 - z];
      const m = Math.min(...e);
      const k = e.indexOf(m);
      dx = k === 0 ? -1 : k === 1 ? 1 : 0;
      dz = k === 2 ? -1 : k === 3 ? 1 : 0;
      dist = 1;
      depth = m + r;
    } else {
      if (dist >= r) continue;
      depth = r - dist;
    }
    if (!best || depth > best.d) best = { nx: dx / dist, nz: dz / dist, d: depth };
  }
  return best;
}

function collideCarWorld(c: Car, city: City) {
  for (let pass = 0; pass < 2; pass++)
    for (const side of [1, -1]) {
      const fx = Math.sin(c.h);
      const fz = Math.cos(c.h);
      const px = c.x + fx * CAR.axle * side;
      const pz = c.z + fz * CAR.axle * side;
      const hit = pushOut(city, px, pz, CAR.radius);
      if (!hit) continue;
      c.x += hit.nx * hit.d;
      c.z += hit.nz * hit.d;
      // Velocity of the contact point (body velocity plus yaw).
      const vn = c.vx * hit.nx + c.vz * hit.nz;
      if (vn < 0) {
        c.vx -= (1 + CAR.restitution) * vn * hit.nx;
        c.vz -= (1 + CAR.restitution) * vn * hit.nz;
        // Scrape friction along the wall.
        c.vx *= 0.9;
        c.vz *= 0.9;
        // Glancing hits spin the car: torque from the lever arm.
        const lever = side * (fx * hit.nz - fz * hit.nx);
        c.w += lever * vn * 0.12;
        c.impact = Math.max(c.impact, -vn);
        if (-vn > 6) c.health -= (-vn - 6) * 1.6;
      }
    }
}

/** Resolve overlaps between two cars (equal-ish masses; police are heavier). */
export function collideCars(a: Car, b: Car): number {
  let best = 0;
  for (const sa of [1, -1])
    for (const sb of [1, -1]) {
      const ax = a.x + Math.sin(a.h) * CAR.axle * sa;
      const az = a.z + Math.cos(a.h) * CAR.axle * sa;
      const bx = b.x + Math.sin(b.h) * CAR.axle * sb;
      const bz = b.z + Math.cos(b.h) * CAR.axle * sb;
      const dx = bx - ax;
      const dz = bz - az;
      const d = Math.hypot(dx, dz);
      const min = CAR.radius * 2;
      if (d >= min || d === 0) continue;
      const nx = dx / d;
      const nz = dz / d;
      const ma = a.police ? 1.6 : 1;
      const mb = b.police ? 1.6 : 1;
      const pa = mb / (ma + mb);
      const pb = ma / (ma + mb);
      const depth = min - d;
      a.x -= nx * depth * pa;
      a.z -= nz * depth * pa;
      b.x += nx * depth * pb;
      b.z += nz * depth * pb;
      const rel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (rel < 0) {
        const j = -(1 + 0.3) * rel;
        a.vx -= j * nx * pa;
        a.vz -= j * nz * pa;
        b.vx += j * nx * pb;
        b.vz += j * nz * pb;
        a.w += sa * 0.05 * rel;
        b.w -= sb * 0.05 * rel;
        best = Math.max(best, -rel);
        if (-rel > 7) {
          a.health -= (-rel - 7) * 1.2 * pa;
          b.health -= (-rel - 7) * 1.2 * pb;
        }
      }
    }
  a.impact = Math.max(a.impact, best);
  b.impact = Math.max(b.impact, best);
  return best;
}
