import { describe, expect, it } from "vitest";
import { Fx } from "../src/fx";
import { makeCar } from "../src/physics";
import { POOLS } from "../src/scene";
import { place } from "./helpers";

describe("effects", () => {
  it("lays a pair of skid marks while sliding, spaced by distance", () => {
    const fx = new Fx(1);
    const c = place(makeCar(0, "car0", false), 100, 100, 0, 15);
    c.slip = 5;
    fx.step([c], 0);
    expect(fx.skids.filter(Boolean)).toHaveLength(2);
    fx.step([c], 1);
    expect(fx.skids.filter(Boolean)).toHaveLength(2);
    c.z += 1.2;
    fx.step([c], 2);
    expect(fx.skids.filter(Boolean)).toHaveLength(4);
  });

  it("skid marks are a ring buffer", () => {
    const fx = new Fx(1);
    const c = place(makeCar(0, "car0", false), 100, 100, 0, 15);
    c.slip = 5;
    for (let i = 0; i < POOLS.skids; i++) {
      c.z += 2;
      fx.step([c], i);
    }
    expect(fx.skids).toHaveLength(POOLS.skids);
  });

  it("hard hits throw sparks that fall and die", () => {
    const fx = new Fx(1);
    const c = place(makeCar(0, "car0", false), 100, 100, 0);
    c.impact = 12;
    fx.step([c], 0);
    expect(fx.sparks.length).toBe(6);
    c.impact = 0;
    for (let i = 0; i < 60; i++) fx.step([c], i + 1);
    expect(fx.sparks).toHaveLength(0);
  });

  it("explosions burst sparks and smoke within the pools", () => {
    const fx = new Fx(1);
    for (let i = 0; i < 5; i++) fx.explode(50, 50);
    expect(fx.sparks.length).toBe(POOLS.sparks);
    expect(fx.smoke.length).toBe(POOLS.smoke);
  });

  it("damaged and burning cars smoke, healthy ones don't", () => {
    const run = (health: number, wrecked: number) => {
      const fx = new Fx(3);
      const c = place(makeCar(0, "car0", false), 100, 100, 0);
      c.health = health;
      c.wrecked = wrecked;
      for (let t = 1; t < 300; t++) fx.step([c], t);
      return fx.smoke.length;
    };
    expect(run(100, 0)).toBe(0);
    expect(run(20, 0)).toBeGreaterThan(0);
    expect(run(0, 1)).toBeGreaterThan(run(20, 0));
  });

  it("is deterministic for a seed", () => {
    const a = new Fx(9);
    const b = new Fx(9);
    a.explode(1, 2);
    b.explode(1, 2);
    expect(a.sparks).toEqual(b.sparks);
  });
});
