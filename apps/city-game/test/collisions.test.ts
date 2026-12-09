import { describe, expect, it } from "vitest";
import { BLOCK, cellKey, generateCity, type City, type Rect } from "../src/city";
import { CAR, collideCars, DT, forwardSpeed, makeCar, pushOutOfCar, speed, stepCar, type Car } from "../src/physics";
import { ringPoint } from "../src/peds";
import { emptyGame, openCity, place, run } from "./helpers";

const city = generateCity(2026);

/** The drawn car is a 2.0 x 4.4 m box (scene.ts); depth is measured against that, not the collider. */
const HW = 1.0;
const HL = 2.2;

/** A world holding only these solids. */
function worldOf(...solids: Rect[]): City {
  const cells = new Map<number, Rect[]>();
  for (const s of solids)
    for (let cx = Math.floor(s.x0 / BLOCK) - 1; cx <= Math.floor(s.x1 / BLOCK) + 1; cx++)
      for (let cz = Math.floor(s.z0 / BLOCK) - 1; cz <= Math.floor(s.z1 / BLOCK) + 1; cz++) {
        const k = cellKey(cx, cz);
        cells.set(k, [...(cells.get(k) ?? []), s]);
      }
  return { ...openCity(city), cells, solids };
}

/** Depth the drawn car box sinks into a rectangle (SAT; 0 when apart). */
function depthIntoRect(c: Car, r: Rect): number {
  const fx = Math.sin(c.h), fz = Math.cos(c.h), rx = -fz, rz = fx;
  const hx = (r.x1 - r.x0) / 2, hz = (r.z1 - r.z0) / 2;
  const dx = (r.x0 + r.x1) / 2 - c.x, dz = (r.z0 + r.z1) / 2 - c.z;
  let min = Infinity;
  for (const [ax, az] of [[1, 0], [0, 1], [fx, fz], [rx, rz]]) {
    const o = HL * Math.abs(fx * ax + fz * az) + HW * Math.abs(rx * ax + rz * az) + hx * Math.abs(ax) + hz * Math.abs(az) - Math.abs(dx * ax + dz * az);
    if (o <= 0) return 0;
    min = Math.min(min, o);
  }
  return min;
}

/** Depth two drawn car boxes sink into each other. */
function depthBetween(a: Car, b: Car): number {
  const axes = [[Math.sin(a.h), Math.cos(a.h)], [-Math.cos(a.h), Math.sin(a.h)], [Math.sin(b.h), Math.cos(b.h)], [-Math.cos(b.h), Math.sin(b.h)]];
  const dx = b.x - a.x, dz = b.z - a.z;
  let min = Infinity;
  for (const [ax, az] of axes) {
    const rad = (c: Car) => HL * Math.abs(Math.sin(c.h) * ax + Math.cos(c.h) * az) + HW * Math.abs(-Math.cos(c.h) * ax + Math.sin(c.h) * az);
    const o = rad(a) + rad(b) - Math.abs(dx * ax + dz * az);
    if (o <= 0) return 0;
    min = Math.min(min, o);
  }
  return min;
}

const wall: Rect = { x0: 100, z0: 0, x1: 130, z1: 400 };
const car = (x: number, z: number, h: number, v: number) => place(makeCar(0, "car0", false), x, z, h, v);

describe("car vs the world uses the drawn body", () => {
  it("a car stopped against a wall touches it, never sinks in", () => {
    const w = worldOf(wall);
    const c = car(90, 200, Math.PI / 2, 25);
    let deepest = 0;
    for (let i = 0; i < 180; i++) {
      c.throttle = 1;
      stepCar(c, w);
      deepest = Math.max(deepest, depthIntoRect(c, wall));
    }
    expect(deepest).toBeLessThan(0.05);
    // Flush: the nose is at the wall face (the old circles stopped 17 cm short).
    expect(wall.x0 - c.x).toBeLessThan(HL + 0.1);
  });

  it("a shallow scrape slides along the wall and keeps its speed", () => {
    for (const deg of [8, 15, 30]) {
      const w = worldOf(wall);
      const a = (deg * Math.PI) / 180;
      const c = car(wall.x0 - 1.6 - Math.sin(a) * 12, 100, a, 22);
      let min = Infinity, touched = false;
      for (let i = 0; i < 120; i++) {
        c.throttle = 1;
        stepCar(c, w);
        if (c.impact > 0) touched = true;
        if (touched) min = Math.min(min, speed(c));
      }
      expect(touched).toBe(true);
      // The circle collider scraped 8 deg down to ~58% and 30 deg to ~19% of entry speed; a slide keeps most of it.
      expect(min).toBeGreaterThan(speed(car(0, 0, 0, 22)) * (deg === 30 ? 0.6 : 0.85));
      expect(c.z).toBeGreaterThan(110);
    }
  });

  it("a straight hit bounces back with some energy and does not stick or spin", () => {
    const w = worldOf(wall);
    const c = car(90, 200, Math.PI / 2, 22);
    for (let i = 0; i < 40; i++) { c.throttle = 0; stepCar(c, w); }
    expect(c.vx).toBeLessThan(0);
    expect(-c.vx).toBeLessThan(22 * 0.5);
    expect(Math.abs(c.w)).toBeLessThan(0.5);
  });

  it("never tunnels through a thin solid, even at 100 m/s on a coarse step", () => {
    for (const v of [36, 60, 100])
      for (let dir = 0; dir < 4; dir++)
        for (let off = -1.2; off <= 1.2001; off += 0.6) {
          const booth: Rect = { x0: 199.45, z0: 199.45, x1: 200.55, z1: 200.55 };
          const w = worldOf(booth);
          const h = (dir * Math.PI) / 2;
          const fx = Math.sin(h), fz = Math.cos(h);
          const c = car(200 - fx * 30 + fz * off, 200 - fz * 30 - fx * off, h, v);
          let passed = false, deepest = 0;
          for (let i = 0; i < 120; i++) {
            c.throttle = 1;
            stepCar(c, w, 100);
            deepest = Math.max(deepest, depthIntoRect(c, booth));
            if ((c.x - 200) * fx + (c.z - 200) * fz > 1.5 && deepest > 0.5) passed = true;
          }
          expect(passed).toBe(false);
          expect(deepest).toBeLessThan(0.5);
        }
  });

  it("a car slipping through a 2 m gap between two buildings is not snagged on the corners", () => {
    const a: Rect = { x0: 100, z0: 100, x1: 130, z1: 130 };
    const b: Rect = { x0: 132.4, z0: 100, x1: 162, z1: 130 };
    const w = worldOf(a, b);
    // 2.4 m gap, 2.0 m car: drives straight through.
    const c = car(131.2, 90, 0, 18);
    for (let i = 0; i < 150; i++) { c.throttle = 1; stepCar(c, w); }
    expect(c.z).toBeGreaterThan(130 + HL);
    expect(speed(c)).toBeGreaterThan(17);
  });

  it("cannot be driven out of the city at full throttle", () => {
    const g = emptyGame();
    for (const [x, z, h] of [[20, 192, -Math.PI / 2], [364, 192, Math.PI / 2], [192, 20, Math.PI], [192, 364, 0]] as const) {
      const c = place(g.cars[0], x, z, h, 30);
      for (let i = 0; i < 600; i++) { c.throttle = 1; stepCar(c, g.city); }
      expect(c.x).toBeGreaterThan(-9);
      expect(c.z).toBeGreaterThan(-9);
      expect(c.x).toBeLessThan(g.city.solids.length ? 384 + 9 : 0);
    }
  });

  it("lamp posts are solid and tree trunks are no wider than drawn plus a hand", () => {
    const posts = city.solids.filter((s) => s.post);
    expect(posts.length).toBeGreaterThan(200);
    const t = city.trees[0];
    const trunk = city.solids.find((s) => Math.abs((s.x0 + s.x1) / 2 - t.x) < 1e-6 && Math.abs((s.z0 + s.z1) / 2 - t.z) < 1e-6)!;
    expect(trunk.x1 - trunk.x0).toBeLessThanOrEqual(0.5 + 1e-9);
    // A car driven into a lamp post stops against it.
    const p = posts[0];
    const w = worldOf(p);
    const px = (p.x0 + p.x1) / 2, pz = (p.z0 + p.z1) / 2;
    const c = car(px - 20, pz, Math.PI / 2, 20);
    let deepest = 0;
    for (let i = 0; i < 120; i++) { c.throttle = 1; stepCar(c, w); deepest = Math.max(deepest, depthIntoRect(c, p)); }
    expect(deepest).toBeLessThan(0.1);
    expect(c.x).toBeLessThan(px);
  });
});

describe("car vs car", () => {
  it("fast head-on cars bounce apart instead of passing through each other", () => {
    for (const v of [12, 25, 34]) {
      const a = car(200, 100, 0, v);
      const b = place(makeCar(1, "car1", false), 200.8, 160, Math.PI, v);
      let deepest = 0;
      for (let i = 0; i < 120; i++) {
        a.throttle = b.throttle = 1;
        stepCar(a, openCity(city)); stepCar(b, openCity(city));
        collideCars(a, b);
        deepest = Math.max(deepest, depthBetween(a, b));
      }
      expect(deepest).toBeLessThan(0.6);
      expect(b.z).toBeGreaterThan(a.z);
    }
  });

  it("conserves momentum and loses energy in a collision", () => {
    const a = car(200, 100, 0, 15);
    const b = place(makeCar(1, "car1", false), 200.5, 100 + 2 * HL - 0.3, Math.PI, 5);
    const p0 = a.vz + b.vz;
    const ke0 = speed(a) ** 2 + speed(b) ** 2;
    collideCars(a, b);
    expect(Math.abs(a.vz + b.vz - p0)).toBeLessThan(1e-6);
    expect(speed(a) ** 2 + speed(b) ** 2).toBeLessThan(ke0);
  });

  it("a heavier police car shoves a lighter car harder than it is shoved back", () => {
    const civ = car(200, 100, 0, 0);
    const cop = place(makeCar(1, "car1", true), 200, 100 + 2 * HL - 0.3, Math.PI, 12);
    collideCars(civ, cop);
    expect(Math.abs(civ.vz)).toBeGreaterThan(Math.abs(cop.vz));
  });

  it("cars spawned overlapping are eased apart over a few ticks, not teleported", () => {
    const a = car(200, 100, 0, 0);
    const b = place(makeCar(1, "car1", false), 200, 102, 0, 0);
    collideCars(a, b);
    expect(Math.hypot(a.x - 200, a.z - 100)).toBeLessThan(1);
    for (let i = 0; i < 60; i++) collideCars(a, b);
    expect(depthBetween(a, b)).toBeLessThan(0.1);
  });

  it("a car rammed into a building stays out of it", () => {
    const g = emptyGame();
    const bd = city.buildings.find((q) => q.x0 > 150 && q.x1 - q.x0 > 12 && q.z1 - q.z0 > 12 && q.z0 > 100 && q.z1 < 280 && city.blocks.some((bk) => Math.abs(bk.lot.x0 - q.x0) < 1e-6))!;
    for (const v of [8, 26, 34]) {
      const zc = (bd.z0 + bd.z1) / 2;
      const parked = place(g.cars[3], bd.x0 - 1.45, zc, 0, 0);
      parked.driver = "none";
      parked.handbrake = true;
      const ram = place(g.cars[4], bd.x0 - 15, zc, Math.PI / 2, v);
      ram.driver = "player";
      let deepest = 0;
      for (let t = 0; t < 240; t++) {
        ram.throttle = 1;
        g.step({ buttons: 0, x: 0, y: 0 });
        g.events.length = 0;
        deepest = Math.max(deepest, depthIntoRect(parked, bd));
      }
      expect(deepest).toBeLessThan(0.15);
      expect(parked.x).toBeLessThan(bd.x0);
    }
  });
});

describe("people vs cars", () => {
  it("pushOutOfCar uses the box: a point beside the door is clear, one inside is pushed out", () => {
    const c = car(200, 200, 0, 0);
    expect(pushOutOfCar(c, 200 + HW + 0.5, 200, 0.3)).toBeNull();
    const hit = pushOutOfCar(c, 200 + 0.5, 200 + 1, 0.3);
    expect(hit).not.toBeNull();
    expect(hit!.d).toBeGreaterThan(0);
  });

  it("a person standing in a car's body is moved out of it", () => {
    const g = emptyGame();
    const p = g.peds.list[0];
    const c = place(g.cars[0], 200, 200, 0, 0);
    g.peds.spawnNear(p, 0, 50);
    p.x = 200.2;
    p.z = 200.5;
    run(g, 5);
    expect(Math.abs(p.x - c.x) > HW || Math.abs(p.z - c.z) > HL || p.state === "dead" || p.state === "gone").toBe(true);
  });

  it("walkers turn round at a car parked on their sidewalk instead of walking through it", () => {
    const g = emptyGame();
    const p = g.peds.list[0];
    expect(g.peds.spawnNear(p, 0, 50)).toBe(true);
    const b = p.block!;
    const [bx, bz] = ringPoint(b, p.s + p.dir * 4);
    place(g.cars[0], bx, bz, 0, 0).driver = "none";
    const dir0 = p.dir;
    let flipped = false;
    for (let i = 0; i < 60 * 8 && !flipped; i++) {
      run(g, 1);
      if (p.state !== "walk") break;
      if (p.dir !== dir0) flipped = true;
    }
    expect(flipped || p.state !== "walk").toBe(true);
  });
});

describe("determinism", () => {
  it("the same scripted hits replay bit for bit", () => {
    const go = () => {
      const w = worldOf(wall);
      const c = car(90, 200, Math.PI / 2 - 0.2, 25);
      const b = place(makeCar(1, "car1", false), 95, 215, 0.5, 10);
      for (let i = 0; i < 300; i++) { c.throttle = 1; b.throttle = 0.5; stepCar(c, w); stepCar(b, w); collideCars(c, b); }
      return [c.x, c.z, c.h, b.x, b.z, b.h, c.health];
    };
    expect(go()).toEqual(go());
  });
});

void DT;
void forwardSpeed;
void CAR;
