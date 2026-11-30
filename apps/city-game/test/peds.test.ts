import { describe, expect, it } from "vitest";
import { WALK } from "../src/city";
import { ringPoint, type Ped } from "../src/peds";
import { emptyGame, place, run } from "./helpers";

const near = (g: ReturnType<typeof emptyGame>, n = 1) => {
  const out: Ped[] = [];
  for (const p of g.peds.list) {
    if (out.length >= n) break;
    if (g.peds.spawnNear(p, 0, 50)) out.push(p);
  }
  return out;
};

describe("pedestrians", () => {
  it("ringPoint walks the sidewalk ring of a block and wraps around", () => {
    const g = emptyGame();
    const b = g.city.blocks[10];
    const inset = WALK / 2;
    const w = b.outer.x1 - b.outer.x0 - 2 * inset;
    const d = b.outer.z1 - b.outer.z0 - 2 * inset;
    const len = 2 * (w + d);
    expect(ringPoint(b, 0)).toEqual([b.outer.x0 + inset, b.outer.z0 + inset]);
    expect(ringPoint(b, len)).toEqual(ringPoint(b, 0));
    expect(ringPoint(b, -1)).toEqual(ringPoint(b, len - 1));
    for (let s = 0; s < len; s += 3.7) {
      const [x, z] = ringPoint(b, s);
      const onEdge = Math.abs(x - (b.outer.x0 + inset)) < 1e-9 || Math.abs(x - (b.outer.x1 - inset)) < 1e-9 || Math.abs(z - (b.outer.z0 + inset)) < 1e-9 || Math.abs(z - (b.outer.z1 - inset)) < 1e-9;
      expect(onEdge).toBe(true);
    }
  });

  it("walkers stay on their sidewalk ring", () => {
    const g = emptyGame();
    const peds = near(g, 6);
    run(g, 60 * 5);
    for (const p of peds) {
      if (p.state !== "walk") continue;
      const [x, z] = ringPoint(p.block!, p.s);
      expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(1);
    }
  });

  it("scare makes people in range flee, then return to the sidewalk and walk on", () => {
    const g = emptyGame();
    const [p, far] = near(g, 2);
    Object.assign(far, { x: p.x + 100, z: p.z });
    const d0 = 0;
    g.peds.scare(p.x + 3, p.z, 10, 2);
    expect(p.state).toBe("flee");
    expect(far.state).toBe("walk");
    run(g, 30);
    expect(Math.hypot(p.x - (p.fromX), p.z - p.fromZ)).toBeGreaterThan(d0 + 3);
    run(g, 60 * 4);
    expect(["return", "walk"]).toContain(p.state);
    run(g, 60 * 6);
    expect(p.state).toBe("walk");
  });

  it("a fast car knocks someone down; a slow one only shoves", () => {
    const g = emptyGame();
    const [p, q] = near(g, 2);
    const c = place(g.cars[3], p.x, p.z - 2.2, 0, 3);
    run(g, 1);
    expect(p.state).not.toBe("dead");
    c.active = false;
    place(g.cars[4], q.x, q.z - 2.2, 0, 12);
    const events = run(g, 2);
    expect(q.state).toBe("dead");
    expect(g.peds.hits).toBe(1);
    const splat = events.find((e) => e.type === "splat")!;
    expect(splat.by).toBe("traffic");
  });

  it("cops running people over are tagged as police", () => {
    const g = emptyGame();
    const [p] = near(g);
    const cop = g.cars.find((c) => c.police)!;
    place(cop, p.x, p.z - 2.2, 0, 12);
    const events = run(g, 2);
    expect(events.find((e) => e.type === "splat")!.by).toBe("police");
  });

  it("the dead lie there for a while, then go", () => {
    const g = emptyGame();
    const [p] = near(g);
    place(g.cars[3], p.x, p.z - 2.2, 0, 12);
    run(g, 2);
    expect(p.state).toBe("dead");
    run(g, 60 * 8);
    expect(p.state).toBe("dead");
    run(g, 60 * 2);
    expect(p.state).toBe("gone");
  });

  it("people dive out of the way of the player's fast car", () => {
    const g = emptyGame();
    const [p] = near(g);
    const c = place(g.cars[3], p.x, p.z - 10, 0, 14);
    g.hero.car = c;
    g.hero.state = "driving";
    c.driver = "player";
    run(g, 7);
    expect(["flee", "dead"]).toContain(p.state);
  });

  it("eject drops a fleeing driver at the door", () => {
    const g = emptyGame();
    const p = g.peds.eject(g.hero.x + 2, g.hero.z)!;
    expect(p.state).toBe("flee");
    expect(p.block).not.toBeNull();
    expect([p.fromX, p.fromZ]).toEqual([g.hero.x, g.hero.z]);
  });

  it("keeps a crowd around the player", () => {
    const g = emptyGame();
    g.peds.target = 30;
    run(g, 60 * 5);
    const live = g.peds.list.filter((p) => p.state !== "gone").length;
    expect(live).toBeGreaterThan(20);
    expect(live).toBeLessThanOrEqual(30);
  });
});
