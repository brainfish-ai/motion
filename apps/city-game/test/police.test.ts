import { describe, expect, it, vi } from "vitest";
import { generateCity } from "../src/city";
import type { Game } from "../src/game";
import { makeCar, type Car } from "../src/physics";
import { CRIME, Police } from "../src/police";
import { emptyGame, place, run } from "./helpers";

const city = generateCity(2026);
// The road down x = 192 is open from z = 150 to 238 (junctions at 144, 192 and 240).
const X = 192;

/** A minimal stand-in for Game: just what Police reads, so tests control every cop. */
function fakeGame(copCount = 6) {
  const cars: Car[] = [];
  for (let i = 0; i < copCount; i++) cars.push(makeCar(i, `cop${i}`, true));
  const g = {
    city,
    cars,
    tick: 0,
    hero: { x: X, z: 200, vx: 0, vz: 0, h: 0, state: "foot" as string, car: null },
    traffic: {
      plans: [] as unknown[],
      spawnNear: vi.fn((c: Car) => {
        place(c, X, 300, Math.PI);
        return true;
      }),
    },
    busted: vi.fn(),
  };
  const police = new Police(g as unknown as Game);
  const step = (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      police.step();
      g.tick++;
    }
  };
  return { g, police, step };
}

describe("wanted level", () => {
  it("whole points of heat are stars, capped at five", () => {
    const { police } = fakeGame();
    expect(police.stars).toBe(0);
    police.crime(0.9);
    expect(police.stars).toBe(0);
    police.crime(CRIME.hitCop);
    expect(police.stars).toBe(1);
    police.crime(100);
    expect(police.heat).toBeCloseTo(5.99);
    expect(police.stars).toBe(5);
  });

  it("crimes are weighted: seen hijacks and wrecked cops cost more", () => {
    expect(CRIME.hijackSeen).toBeGreaterThan(CRIME.hijack);
    expect(CRIME.wreckCop).toBeGreaterThan(CRIME.runOver);
  });

  it("a crime resets the out-of-sight clock", () => {
    const { police } = fakeGame();
    police.unseen = 9;
    police.crime(1);
    expect(police.unseen).toBe(0);
  });

  it("cools off only after 6 s out of sight, and twice as fast after 14 s", () => {
    const { police, step } = fakeGame(0);
    police.crime(4.5);
    step(60 * 6 - 2);
    expect(police.heat).toBeCloseTo(4.5);
    step(60 * 4);
    const slow = 4.5 - police.heat;
    expect(slow).toBeCloseTo(0.14 * 4, 1);
    step(60 * 6);
    const before = police.heat;
    step(60 * 2);
    expect(before - police.heat).toBeCloseTo(0.28 * 2, 1);
    step(60 * 60);
    expect(police.stars).toBe(0);
    // The last star cools all the way: no leftover heat under one star.
    expect(police.heat).toBe(0);
  });

  it("the last star cools off fully, so a small crime later stays at zero stars", () => {
    const { police, step } = fakeGame(0);
    police.crime(1.5);
    step(60 * 6 - 2 + 60 * 8 + 60);
    expect(police.stars).toBe(0);
    expect(police.heat).toBeGreaterThan(0);
    step(60 * 10);
    expect(police.heat).toBe(0);
    police.crime(0.9);
    expect(police.stars).toBe(0);
  });

  it("does not cool off while a cop can see you", () => {
    const { g, police, step } = fakeGame(1);
    police.crime(2.5);
    place(g.cars[0], X, 220, Math.PI);
    g.cars[0].driver = "ai";
    step(60 * 10);
    expect(police.seen).toBe(true);
    expect(police.unseen).toBe(0);
    expect(police.heat).toBeCloseTo(2.5);
  });

  it("line of sight is blocked by buildings", () => {
    const { police } = fakeGame();
    const b = city.buildings[0];
    expect(police.clear(X, 150, X, 238)).toBe(true);
    expect(police.clear(b.x0 - 5, (b.z0 + b.z1) / 2, b.x1 + 5, (b.z0 + b.z1) / 2)).toBe(false);
  });
});

describe("cop spawns", () => {
  it.each([
    [0, 0],
    [1, 2],
    [3, 4],
    [5, 6],
  ])("%i stars bring %i units", (stars, units) => {
    const { police, step } = fakeGame();
    police.crime(stars + 0.5);
    // Keep them from seeing the player or busting: hold the clock at zero.
    step(40 * 10);
    expect(police.cops).toHaveLength(units);
  });

  it("units spawn one at a time, every 40 ticks", () => {
    const { g, police, step } = fakeGame();
    police.crime(5);
    step(1);
    expect(police.cops).toHaveLength(1);
    step(39);
    expect(police.cops).toHaveLength(1);
    step(1);
    expect(police.cops).toHaveLength(2);
    expect(g.traffic.spawnNear).toHaveBeenCalledWith(expect.anything(), 70, 115);
  });

  it("with the heat off they drive away and are recycled out of sight", () => {
    const { g, police, step } = fakeGame(1);
    const cop = place(g.cars[0], X, 230, Math.PI);
    cop.driver = "ai";
    step(1);
    expect(cop.throttle).toBe(0.4);
    expect(cop.active).toBe(true);
    cop.z = 200 + 111;
    step(1);
    expect(cop.active).toBe(false);
  });
});

describe("the chase", () => {
  const chaser = (z: number, h: number) => {
    const f = fakeGame(1);
    f.police.crime(2.5);
    const cop = place(f.g.cars[0], X, z, h);
    cop.driver = "ai";
    return { ...f, cop };
  };

  it("drives straight at a player in sight", () => {
    const { cop, step } = chaser(230, Math.PI);
    step(1);
    expect(cop.throttle).toBe(1);
    expect(Math.abs(cop.steer)).toBeLessThan(0.05);
  });

  it("turns hard when the player is behind it", () => {
    const { cop, step } = chaser(230, 0);
    step(1);
    expect(Math.abs(cop.steer)).toBe(1);
  });

  it("eases off next to a slow player: arrests, not kills", () => {
    const { cop, step } = chaser(207, Math.PI);
    cop.vz = -8;
    step(1);
    expect(cop.throttle).toBe(-1);
    cop.vz = 0;
    step(1);
    expect(cop.throttle).toBeLessThanOrEqual(0.15);
  });

  it("backs out when stuck", () => {
    const { cop, step } = chaser(230, Math.PI);
    // Pressing on but going nowhere (physics isn't stepped here) for over 1.2 s.
    step(80);
    expect(cop.throttle).toBe(-1);
    expect(Math.abs(cop.steer)).toBe(1);
  });

  it("routes over the road grid when the player is out of sight", () => {
    const f = fakeGame(1);
    f.police.crime(2.5);
    f.g.hero.x = 96 + 7 + 2;
    f.g.hero.z = 100;
    const cop = place(f.g.cars[0], X, 200, Math.PI);
    cop.driver = "ai";
    f.step(1);
    const via = f.police.chases.get(cop.id)!.via!;
    expect(via).not.toBeNull();
    // A junction: both coordinates on the 48 m grid.
    expect(via[0] % 48).toBe(0);
    expect(via[1] % 48).toBe(0);
  });
});

describe("busted", () => {
  const pinned = (state: string, speed = 0) => {
    const f = fakeGame(1);
    f.police.crime(1.5);
    f.g.hero.state = state;
    f.g.hero.vx = speed;
    const cop = place(f.g.cars[0], X + 3, 200, Math.PI);
    cop.driver = "ai";
    return f;
  };

  it("on foot: a cop within reach for a second", () => {
    const { g, step } = pinned("foot");
    step(55);
    expect(g.busted).not.toHaveBeenCalled();
    step(10);
    expect(g.busted).toHaveBeenCalledTimes(1);
  });

  it("in a car: stopped next to a cop for over 2.2 s", () => {
    const { g, step } = pinned("driving");
    step(120);
    expect(g.busted).not.toHaveBeenCalled();
    step(20);
    expect(g.busted).toHaveBeenCalled();
  });

  it("not while you're still moving", () => {
    const { g, step } = pinned("driving", 6);
    step(300);
    expect(g.busted).not.toHaveBeenCalled();
  });

  it("not with no stars, and not by a wrecked cop", () => {
    const a = pinned("foot");
    a.police.heat = 0;
    a.step(120);
    expect(a.g.busted).not.toHaveBeenCalled();
    const b = pinned("foot");
    b.g.cars[0].wrecked = 1;
    b.step(120);
    expect(b.g.busted).not.toHaveBeenCalled();
  });

  it("reset clears the heat", () => {
    const { police } = pinned("foot");
    police.reset();
    expect(police.heat).toBe(0);
    expect(police.stars).toBe(0);
  });
});

describe("in the real game", () => {
  it("a wanted player gets chased and, standing still, busted", () => {
    const g = emptyGame();
    g.police.crime(1.5);
    const events = run(g, 60 * 40);
    expect(events.some((e) => e.type === "busted")).toBe(true);
  });
});

it("light bars alternate red and blue every 9 ticks", () => {
  expect(Police.flash(0, 0)).toBe(0);
  expect(Police.flash(9, 0)).toBe(1);
  expect(Police.flash(18, 0)).toBe(0);
  expect(Police.flash(0, 2)).toBe(Police.flash(14, 0));
});
