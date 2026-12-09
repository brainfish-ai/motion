/**
 * Arcade car physics and collision. A car is the same 2.0 x 4.4 m box that is
 * drawn (an oriented rectangle), people are one circle, and buildings, trunks,
 * posts and the city edge are axis-aligned rectangles. A hit pushes the car
 * out along the smallest-overlap axis and then applies an impulse at the
 * contact point (so a glancing blow slides and swings the car round, and a
 * head-on one bounces). Everything steps at a fixed 60 Hz with plain
 * arithmetic, so a run is reproducible from its seed and input log.
 */
import { solidsNear, type City, type Rect } from "./city";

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
  /** Half width and half length of the drawn body (scene.ts: 2.0 x 4.4). */
  halfW: 1.0,
  halfL: 2.2,
  restitution: 0.35,
  /** Sliding friction at a contact: the share of the push that is scraped off along the surface. */
  friction: 0.18,
  /** Yaw inertia as a multiple of mass: bigger than a real car's so hits swing it less. */
  inertia: 4,
  /** Never spin faster than this after a hit, rad/s. */
  maxSpin: 3.5,
};

/** Cars weigh the same, police a bit more. */
export const mass = (c: { police: boolean }): number => (c.police ? 1.6 : 1);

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
  c.roll += (Math.max(-6, Math.min(6, c.w * vf * 0.35)) - c.roll) * Math.min(1, 8 * DT);
  c.pitch += (Math.max(-4, Math.min(4, -t * 2.2)) - c.pitch) * Math.min(1, 6 * DT);
  c.impact = 0;
  // Move in sub-steps of at most 0.8 m so a very fast car can't skip over a thin solid.
  const sub = Math.min(8, Math.max(1, Math.ceil((Math.hypot(c.vx, c.vz) * DT) / 0.8)));
  for (let k = 0; k < sub; k++) {
    c.x += (c.vx * DT) / sub;
    c.z += (c.vz * DT) / sub;
    collideCarWorld(c, city);
  }
}

/** Push a circle out of the city's solids; returns the push normal and depth, or null. */
export function pushOut(city: City, x: number, z: number, r: number, skipPosts = false): { nx: number; nz: number; d: number } | null {
  let best: { nx: number; nz: number; d: number } | null = null;
  for (const s of solidsNear(city, x, z)) {
    if (skipPosts && s.post) continue;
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

/** Push a circle (a person) out of a car's body; returns the push normal and depth, or null. */
export function pushOutOfCar(c: Car, x: number, z: number, r: number): { nx: number; nz: number; d: number } | null {
  const fx = Math.sin(c.h);
  const fz = Math.cos(c.h);
  // Car-local coordinates: lf along the nose, lr along the right-hand axis (-cos h, sin h).
  const dx = x - c.x;
  const dz = z - c.z;
  const lf = dx * fx + dz * fz;
  const lr = -dx * fz + dz * fx;
  const qf = Math.max(-CAR.halfL, Math.min(CAR.halfL, lf));
  const qr = Math.max(-CAR.halfW, Math.min(CAR.halfW, lr));
  let af = lf - qf;
  let ar = lr - qr;
  let dist = Math.hypot(af, ar);
  let depth: number;
  if (dist === 0) {
    // Centre inside the body: leave by the nearest side.
    const e = [CAR.halfL - lf, lf + CAR.halfL, CAR.halfW - lr, lr + CAR.halfW];
    const m = Math.min(...e);
    const k = e.indexOf(m);
    af = k === 0 ? 1 : k === 1 ? -1 : 0;
    ar = k === 2 ? 1 : k === 3 ? -1 : 0;
    dist = 1;
    depth = m + r;
  } else {
    if (dist >= r) return null;
    depth = r - dist;
  }
  af /= dist;
  ar /= dist;
  return { nx: af * fx - ar * fz, nz: af * fz + ar * fx, d: depth };
}

interface Contact {
  /** Unit normal, pointing from the first body (or the wall) toward the car / second body. */
  nx: number;
  nz: number;
  depth: number;
  /** World position of the deepest point. */
  px: number;
  pz: number;
}

/** The four corners of a car's body. */
function corners(c: Car): [number, number][] {
  const fx = Math.sin(c.h);
  const fz = Math.cos(c.h);
  const rx = -fz;
  const rz = fx;
  const out: [number, number][] = [];
  for (const [a, b] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ])
    out.push([c.x + fx * CAR.halfL * a + rx * CAR.halfW * b, c.z + fz * CAR.halfL * a + rz * CAR.halfW * b]);
  return out;
}

/** Average the points whose score is within a few centimetres of the best one (a flat face hits as one contact). */
function deepest(points: [number, number][], score: (p: [number, number]) => number): [number, number] {
  let best = Infinity;
  for (const p of points) best = Math.min(best, score(p));
  let sx = 0;
  let sz = 0;
  let n = 0;
  for (const p of points)
    if (score(p) < best + 0.05) {
      sx += p[0];
      sz += p[1];
      n++;
    }
  return [sx / n, sz / n];
}

/** Car body against an axis-aligned rectangle (separating axis test); null when apart. */
function carVsRect(c: Car, s: Rect): Contact | null {
  const fx = Math.sin(c.h);
  const fz = Math.cos(c.h);
  const rx = -fz;
  const rz = fx;
  const hx = (s.x1 - s.x0) / 2;
  const hz = (s.z1 - s.z0) / 2;
  const dx = c.x - (s.x0 + s.x1) / 2;
  const dz = c.z - (s.z0 + s.z1) / 2;
  // Cheap reject: the car's bounding circle against the rectangle.
  const reach = Math.hypot(CAR.halfW, CAR.halfL);
  if (Math.abs(dx) > hx + reach || Math.abs(dz) > hz + reach) return null;
  let depth = Infinity;
  let ax = 0;
  let az = 0;
  let own = false;
  for (let k = 0; k < 4; k++) {
    const nx = k === 0 ? 1 : k === 1 ? 0 : k === 2 ? fx : rx;
    const nz = k === 0 ? 0 : k === 1 ? 1 : k === 2 ? fz : rz;
    const pc = CAR.halfL * Math.abs(fx * nx + fz * nz) + CAR.halfW * Math.abs(rx * nx + rz * nz);
    const pr = hx * Math.abs(nx) + hz * Math.abs(nz);
    const dist = dx * nx + dz * nz;
    const o = pc + pr - Math.abs(dist);
    if (o <= 0) return null;
    if (o < depth) {
      depth = o;
      ax = dist < 0 ? -nx : nx;
      az = dist < 0 ? -nz : nz;
      own = k >= 2;
    }
  }
  // (ax, az) points from the rectangle toward the car.
  let px: number;
  let pz: number;
  if (!own) {
    [px, pz] = deepest(corners(c), (p) => p[0] * ax + p[1] * az);
  } else {
    const rc: [number, number][] = [
      [s.x0, s.z0],
      [s.x1, s.z0],
      [s.x0, s.z1],
      [s.x1, s.z1],
    ];
    [px, pz] = deepest(rc, (p) => -(p[0] * ax + p[1] * az));
  }
  return { nx: ax, nz: az, depth, px, pz };
}

/** Yaw "cross product" of a lever arm and a direction, matching the heading convention (forward = (sin h, cos h)). */
const cross = (rx: number, rz: number, nx: number, nz: number) => rz * nx - rx * nz;

/** Apply an impulse magnitude `j` along (nx, nz) to a car at contact lever (rx, rz): linear and yaw change. */
function kick(c: Car, jx: number, jz: number, rx: number, rz: number, sign: number) {
  const m = mass(c);
  c.vx += (sign * jx) / m;
  c.vz += (sign * jz) / m;
  c.w += (sign * cross(rx, rz, jx, jz)) / (m * CAR.inertia);
  c.w = Math.max(-CAR.maxSpin, Math.min(CAR.maxSpin, c.w));
}

/**
 * Collision impulse between a car and a wall (b = null) or another car at a
 * contact: bounce along the normal, then scrape friction along the surface.
 * Returns the closing speed along the normal (0 when the bodies were already
 * separating).
 */
function impulse(a: Car, b: Car | null, k: Contact): number {
  const ar = [k.px - a.x, k.pz - a.z];
  const br = b ? [k.px - b.x, k.pz - b.z] : [0, 0];
  // Velocity of the contact point on each body: body velocity plus yaw (v + w * (rz, -rx)).
  const va = [a.vx + a.w * ar[1], a.vz - a.w * ar[0]];
  const vb = b ? [b.vx + b.w * br[1], b.vz - b.w * br[0]] : [0, 0];
  const rvx = (b ? vb[0] : 0) - va[0];
  const rvz = (b ? vb[1] : 0) - va[1];
  // Normal points from a toward b (or from the wall toward a); the closing speed is negative of the approach.
  const sgn = b ? 1 : -1;
  const vn = (rvx * k.nx + rvz * k.nz) * sgn;
  if (vn >= 0) return 0;
  const ma = mass(a);
  const mb = b ? mass(b) : 0;
  const eff = (nx: number, nz: number) => {
    const ca = cross(ar[0], ar[1], nx, nz);
    let e = 1 / ma + (ca * ca) / (ma * CAR.inertia);
    if (b) {
      const cb = cross(br[0], br[1], nx, nz);
      e += 1 / mb + (cb * cb) / (mb * CAR.inertia);
    }
    return e;
  };
  // Bounce only for real hits: a resting or sliding contact must not chatter.
  const e = -vn > 2 ? CAR.restitution : 0;
  const j = (-(1 + e) * vn) / eff(k.nx, k.nz);
  // Impulse on a points along (a toward the wall) = -n for a wall contact where n points out of the wall.
  const dir = b ? -1 : 1;
  kick(a, k.nx * j * dir, k.nz * j * dir, ar[0], ar[1], 1);
  if (b) kick(b, k.nx * j, k.nz * j, br[0], br[1], 1);
  // Friction along the surface, capped at a share of the normal impulse (Coulomb).
  const tx0 = rvx - (rvx * k.nx + rvz * k.nz) * k.nx;
  const tz0 = rvz - (rvx * k.nx + rvz * k.nz) * k.nz;
  const tl = Math.hypot(tx0, tz0);
  if (tl > 1e-6) {
    const tx = tx0 / tl;
    const tz = tz0 / tl;
    const jt = Math.min(tl / eff(tx, tz), CAR.friction * j);
    // Friction opposes the sliding of b over a (or of the wall over the car's contact point).
    if (b) {
      kick(a, tx * jt, tz * jt, ar[0], ar[1], 1);
      kick(b, tx * jt, tz * jt, br[0], br[1], -1);
    } else {
      kick(a, tx * jt, tz * jt, ar[0], ar[1], 1);
    }
  }
  return -vn;
}

/**
 * Resolve a car against every solid next to it. Overlaps are removed by moving
 * the car out along the smallest-overlap axis; the normal part of its contact
 * velocity is bounced, the sliding part scraped by friction only in proportion
 * to how hard it pressed in, so a car brushing a wall keeps its speed and
 * slides along it instead of grinding to a halt.
 */
export function collideCarWorld(c: Car, city: City): void {
  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (const s of solidsNear(city, c.x, c.z)) {
      const k = carVsRect(c, s);
      if (!k) continue;
      any = true;
      c.x += k.nx * k.depth;
      c.z += k.nz * k.depth;
      const hit = impulse(c, null, k);
      if (hit > 0) {
        c.impact = Math.max(c.impact, hit);
        if (hit > 6) c.health -= (hit - 6) * 1.6;
      }
    }
    if (!any) break;
  }
}

/** Resolve overlaps between two cars: mass-weighted separation, then a bounce and scrape at the contact point. */
export function collideCars(a: Car, b: Car): number {
  const reach = Math.hypot(CAR.halfW, CAR.halfL) * 2;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (Math.abs(dx) > reach || Math.abs(dz) > reach) return 0;
  const afx = Math.sin(a.h);
  const afz = Math.cos(a.h);
  const bfx = Math.sin(b.h);
  const bfz = Math.cos(b.h);
  let depth = Infinity;
  let ax = 0;
  let az = 0;
  let ownerA = true;
  for (let k = 0; k < 4; k++) {
    const nx = k === 0 ? afx : k === 1 ? -afz : k === 2 ? bfx : -bfz;
    const nz = k === 0 ? afz : k === 1 ? afx : k === 2 ? bfz : bfx;
    const rad = (c: Car) => CAR.halfL * Math.abs(Math.sin(c.h) * nx + Math.cos(c.h) * nz) + CAR.halfW * Math.abs(-Math.cos(c.h) * nx + Math.sin(c.h) * nz);
    const dist = dx * nx + dz * nz;
    const o = rad(a) + rad(b) - Math.abs(dist);
    if (o <= 0) return 0;
    if (o < depth) {
      depth = o;
      ax = dist < 0 ? -nx : nx;
      az = dist < 0 ? -nz : nz;
      ownerA = k < 2;
    }
  }
  // (ax, az) points from a toward b. The contact is b's corner deepest into a, or a's deepest into b.
  const [px, pz] = ownerA
    ? deepest(corners(b), (p) => p[0] * ax + p[1] * az)
    : deepest(corners(a), (p) => -(p[0] * ax + p[1] * az));
  const ma = mass(a);
  const mb = mass(b);
  // Separate in proportion to the other car's weight, at most 0.6 m (plus this tick's travel) so a spawn overlap eases apart.
  const closing = Math.hypot(b.vx - a.vx, b.vz - a.vz) * DT;
  const push = Math.min(depth, 0.6 + closing);
  a.x -= ax * push * (mb / (ma + mb));
  a.z -= az * push * (mb / (ma + mb));
  b.x += ax * push * (ma / (ma + mb));
  b.z += az * push * (ma / (ma + mb));
  const hit = impulse(a, b, { nx: ax, nz: az, depth, px, pz });
  if (hit > 0) {
    if (hit > 7) {
      a.health -= (hit - 7) * 1.2 * (mb / (ma + mb));
      b.health -= (hit - 7) * 1.2 * (ma / (ma + mb));
    }
    a.impact = Math.max(a.impact, hit);
    b.impact = Math.max(b.impact, hit);
  }
  return hit;
}
