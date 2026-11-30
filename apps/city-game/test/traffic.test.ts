import { describe, expect, it } from "vitest";
import { BLOCK, LANE, onRoad, ROAD } from "../src/city";
import { forwardSpeed, speed } from "../src/physics";
import { HEADING, Traffic } from "../src/traffic";
import { emptyGame, place, run } from "./helpers";
import { Game } from "../src/game";

describe("lanes", () => {
  it("keeps right: each direction's lane is on the driver's right", () => {
    // East (h = pi/2): the driver's right is +z.
    expect(Traffic.lane(0, 2, 3, 10)).toEqual([2 * BLOCK + 10, 3 * BLOCK + LANE]);
    // West: right is -z.
    const [, wz] = Traffic.lane(2, 2, 3, 10);
    expect(wz).toBeCloseTo(3 * BLOCK - LANE);
    // South (h = 0, +z): right is -x. North: +x.
    expect(Traffic.lane(1, 2, 3, 10)[0]).toBeCloseTo(2 * BLOCK - LANE);
    expect(Traffic.lane(3, 2, 3, 10)[0]).toBeCloseTo(2 * BLOCK + LANE);
  });

  it("opposite directions are two lanes apart and on the road", () => {
    for (const [a, b] of [
      [0, 2],
      [1, 3],
    ]) {
      const pa = Traffic.lane(a, 4, 4, 20);
      const pb = Traffic.lane(b, 4, 4, -20);
      expect(Math.hypot(pa[0] - pb[0], pa[1] - pb[1])).toBeCloseTo(2 * LANE);
      expect(onRoad(...pa)).toBe(true);
      expect(onRoad(...pb)).toBe(true);
    }
    expect(LANE).toBeLessThan(ROAD / 2);
  });

  it("headings match the lane directions", () => {
    expect(HEADING.map((h) => [Math.round(Math.sin(h)) || 0, Math.round(Math.cos(h)) || 0])).toEqual([
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]);
  });
});

describe("traffic AI", () => {
  it("spawns an AI car in lane, heading down the road toward the next junction", () => {
    const g = emptyGame();
    const c = g.cars[3];
    g.traffic.spawn(c, 0, 2, 4, 12, 8);
    expect(c).toMatchObject({ active: true, driver: "ai", h: HEADING[0], health: 100 });
    expect(forwardSpeed(c)).toBeCloseTo(8);
    const plan = g.traffic.plans[c.id]!;
    expect([plan.ti, plan.tj]).toEqual([3, 4]);
    expect(plan.cruise).toBeGreaterThanOrEqual(9);
    expect(plan.cruise).toBeLessThanOrEqual(13);
    expect(plan.wps[0][0]).toBeGreaterThan(c.x);
  });

  it("drives the road grid: AI cars stay on roads and keep moving", () => {
    const g = new Game(7);
    const miles = new Map<number, number>();
    for (let t = 0; t < 60 * 20; t++) {
      g.step({ buttons: 0, x: 0, y: 0 });
      g.events.length = 0;
      for (const c of g.cars) if (c.active && c.driver === "ai" && !c.police) miles.set(c.id, (miles.get(c.id) ?? 0) + speed(c) / 60);
    }
    const ai = g.cars.filter((c) => c.active && c.driver === "ai" && !c.police);
    expect(ai.length).toBeGreaterThan(15);
    const onroad = ai.filter((c) => onRoad(c.x, c.z)).length;
    expect(onroad / ai.length).toBeGreaterThan(0.9);
    const moved = [...miles.values()].filter((m) => m > 20).length;
    expect(moved).toBeGreaterThan(15);
  });

  it("turns through junctions onto another road", () => {
    const g = emptyGame(11);
    const c = g.cars[3];
    g.traffic.spawn(c, 0, 3, 4, 20, 10);
    const dirs = new Set<number>();
    for (let t = 0; t < 60 * 40; t++) {
      // Ride along so the car is never recycled.
      g.hero.x = c.x + 6;
      g.hero.z = c.z + 6;
      run(g, 1);
      dirs.add(g.traffic.plans[c.id]!.dir);
    }
    expect(dirs.size).toBeGreaterThan(1);
  });

  it("brakes for a stopped car ahead instead of hitting it", () => {
    const g = emptyGame();
    const c = g.cars[3];
    g.traffic.spawn(c, 0, 2, 4, 8, 10);
    const [bx, bz] = Traffic.lane(0, 2, 4, 32);
    const blocker = place(g.cars[4], bx, bz, HEADING[0]);
    blocker.driver = "none";
    run(g, 60 * 3);
    expect(c.health).toBe(100);
    expect(speed(c)).toBeLessThan(2);
    const gap = blocker.x - c.x;
    expect(gap).toBeGreaterThan(3);
    expect(gap).toBeLessThan(10);
  });

  it("panics: drives faster for a while", () => {
    const g = emptyGame();
    const c = g.cars[3];
    g.traffic.spawn(c, 0, 3, 4, 8, 0);
    g.traffic.panic(c, 5);
    expect(g.traffic.plans[c.id]!.panic).toBe(5);
    run(g, 60 * 2.5);
    expect(forwardSpeed(c)).toBeGreaterThan(g.traffic.plans[c.id]!.cruise * 1.2);
  });

  it("keeps the city busy near the player and recycles cars left far behind", () => {
    const g = new Game();
    run(g, 60 * 5);
    const live = () => g.cars.filter((c) => c.active && c.driver === "ai" && !c.police).length;
    expect(live()).toBeGreaterThan(20);
    expect(live()).toBeLessThanOrEqual(g.traffic.target);
    // Teleport the player across town: cars over 125 m away go, new ones arrive near.
    g.hero.x = 20;
    g.hero.z = 20;
    run(g, 1);
    for (const c of g.cars) if (c.active && !c.police && c !== g.hero.car) expect(Math.hypot(c.x - 20, c.z - 20)).toBeLessThanOrEqual(125 + 1);
    run(g, 60 * 5);
    expect(live()).toBeGreaterThan(10);
  });

  it("spawnNear respects the distance band and avoids other cars", () => {
    const g = emptyGame();
    for (let i = 0; i < 12; i++) {
      const c = g.cars[i];
      if (!g.traffic.spawnNear(c, 72, 118)) continue;
      const d = Math.hypot(c.x - g.hero.x, c.z - g.hero.z);
      expect(d).toBeGreaterThanOrEqual(72);
      expect(d).toBeLessThanOrEqual(118);
      for (const o of g.cars) if (o !== c && o.active) expect(Math.hypot(o.x - c.x, o.z - c.z)).toBeGreaterThanOrEqual(9);
    }
  });

  it("wrecks stop and stay stopped", () => {
    const g = emptyGame();
    const c = g.cars[3];
    g.traffic.spawn(c, 0, 2, 4, 8, 10);
    c.wrecked = 1;
    run(g, 120);
    expect(speed(c)).toBeLessThan(0.5);
  });
});
