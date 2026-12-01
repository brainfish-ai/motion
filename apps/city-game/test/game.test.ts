import { describe, expect, it, vi } from "vitest";
import { BLOCK, LANE } from "../src/city";
import { Game, STATIONS } from "../src/game";
import { ENTER, HORN, UP, type Sample } from "../src/input";
import { pushOut, speed } from "../src/physics";
import { CRIME } from "../src/police";
import { Traffic } from "../src/traffic";
import { emptyGame, NONE, place, run } from "./helpers";

const press = (buttons: number): Sample => ({ buttons, x: 0, y: 0 });
const tap = (g: Game, buttons: number) => [...run(g, 1, press(buttons)), ...run(g, 1)];

function enterCar(g: Game) {
  tap(g, ENTER);
  run(g, 30);
  expect(g.hero.state).toBe("driving");
}

describe("getting in and out", () => {
  it("starts on foot next to a parked car", () => {
    const g = new Game();
    expect(g.hero.state).toBe("foot");
    expect(g.nearestCar()).toBe(g.cars[0]);
    expect(g.cars[0].driver).toBe("none");
  });

  it("enters the nearest car through the door, then the radio comes on", () => {
    const g = new Game();
    const car = g.cars[0];
    tap(g, ENTER);
    expect(g.hero.state).toBe("entering");
    expect(g.hero.car).toBe(car);
    const events = run(g, 30);
    expect(g.hero.state).toBe("driving");
    expect(car.driver).toBe("player");
    expect(g.snapshot().car).toBe("car0");
    expect(events.map((e) => e.type)).toContain("enter");
    const radio = events.find((e) => e.type === "radio")!;
    expect(STATIONS).toContain(radio.text);
  });

  it("does nothing with no car in reach", () => {
    const g = emptyGame();
    tap(g, ENTER);
    expect(g.hero.state).toBe("foot");
    expect(g.hero.car).toBeNull();
  });

  it("can't get into a wreck", () => {
    const g = new Game();
    g.cars[0].wrecked = 1;
    expect(g.nearestCar()).not.toBe(g.cars[0]);
  });

  it("enter is edge-triggered: holding the button does not hop back out", () => {
    const g = new Game();
    run(g, 120, press(ENTER));
    expect(g.hero.state).toBe("driving");
  });

  it("drives the car with the hero inside", () => {
    const g = new Game();
    enterCar(g);
    const z0 = g.hero.z;
    run(g, 60, press(UP));
    expect(speed(g.hero)).toBeGreaterThan(5);
    expect(g.hero.x).toBe(g.cars[0].x);
    expect(Math.hypot(g.hero.x - g.cars[0].x, g.hero.z - z0)).toBeGreaterThan(3);
  });

  it("won't jump out at speed, gets out at the door when slow", () => {
    const g = new Game();
    enterCar(g);
    const car = g.cars[0];
    car.vx = Math.sin(car.h) * 15;
    car.vz = Math.cos(car.h) * 15;
    run(g, 1, press(ENTER));
    expect(g.hero.state).toBe("driving");
    car.vx = car.vz = 0;
    run(g, 2);
    tap(g, ENTER);
    expect(g.hero.state).toBe("exiting");
    run(g, 20);
    expect(g.hero.state).toBe("foot");
    expect(g.hero.car).toBeNull();
    expect(car.driver).toBe("none");
    expect(Math.hypot(g.hero.x - car.x, g.hero.z - car.z)).toBeGreaterThan(1.2);
    expect(pushOut(g.city, g.hero.x, g.hero.z, 0.42)).toBeNull();
  });

  it("hijacks a moving car: the driver bails out and runs, and it's a crime", () => {
    const g = emptyGame();
    const c = g.cars[5];
    g.traffic.spawn(c, 0, 4, 4, 9, 0);
    g.hero.x = c.x;
    g.hero.z = c.z - 2.5;
    const events = tap(g, ENTER);
    expect(events.filter((e) => e.type === "hijack")).toHaveLength(1);
    expect(g.traffic.plans[c.id]).toBeNull();
    const ran = g.peds.list.filter((p) => p.state === "flee");
    expect(ran).toHaveLength(1);
    expect(g.police.heat).toBeCloseTo(CRIME.hijack);
    run(g, 30);
    expect(g.hero.car).toBe(c);
    expect(c.driver).toBe("player");
  });

  it("the horn scatters people", () => {
    const g = new Game();
    enterCar(g);
    const scare = vi.spyOn(g.peds, "scare");
    const events = run(g, 25, press(HORN));
    expect(g.horn).toBe(true);
    expect(events.filter((e) => e.type === "horn")).toHaveLength(1);
    expect(scare).toHaveBeenCalledWith(g.hero.x, g.hero.z, 14, 2);
    run(g, 1);
    expect(g.horn).toBe(false);
  });
});

describe("walking", () => {
  it("walks, sprints faster, and can't walk through buildings", () => {
    // West from the start point is open road.
    const a = emptyGame();
    const b = emptyGame();
    const x0 = a.hero.x;
    run(a, 60, { buttons: 0, x: -1, y: 0 });
    run(b, 60, { buttons: 64, x: -1, y: 0 });
    expect(x0 - a.hero.x).toBeGreaterThan(4);
    expect(x0 - b.hero.x).toBeGreaterThan(x0 - a.hero.x + 2);
    expect(a.hero.h).toBeCloseTo(-Math.PI / 2, 1);
    const g = emptyGame();
    const bd = g.city.buildings[0];
    g.hero.x = bd.x0 - 2;
    g.hero.z = (bd.z0 + bd.z1) / 2;
    run(g, 120, { buttons: 0, x: 1, y: 0 });
    expect(g.hero.x).toBeLessThan(bd.x0);
  });
});

describe("determinism", () => {
  const script = (t: number): Sample => ({ buttons: t === 10 ? ENTER : t > 40 ? UP : 0, x: Math.sin(t / 50), y: 0 });
  it("the same seed and inputs replay the same run", () => {
    const a = new Game(77);
    const b = new Game(77);
    run(a, 900, script);
    run(b, 900, script);
    expect(a.snapshot()).toEqual(b.snapshot());
    expect(a.cars.map((c) => [c.x, c.z])).toEqual(b.cars.map((c) => [c.x, c.z]));
  });

  it("a different seed builds a different city", () => {
    expect(new Game(1).city.buildings.map((b) => b.h)).not.toEqual(new Game(2).city.buildings.map((b) => b.h));
  });

  it("effects run on their own RNG, so they never change gameplay", () => {
    const a = emptyGame();
    const b = emptyGame();
    b.fx.explode(100, 100);
    run(a, 120);
    run(b, 120);
    expect(a.rng.next()).toBe(b.rng.next());
  });
});

describe("busted and wasted", () => {
  it("busted: fined by the stars, a beat, then out of jail with no heat", () => {
    const g = emptyGame();
    g.cash = 5000;
    g.police.crime(2.5);
    g.busted();
    expect(g.cash).toBe(5000 - 1000);
    expect(g.events.find((e) => e.type === "busted")!.strength).toBe(1000);
    g.events.length = 0;
    expect(g.down).not.toBeNull();
    // A second bust while down is ignored.
    g.busted();
    expect(g.cash).toBe(4000);
    run(g, 119);
    expect([g.hero.x, g.hero.z]).not.toEqual(g.jail);
    run(g, 2);
    expect([g.hero.x, g.hero.z]).toEqual(g.jail);
    expect(g.hero.state).toBe("foot");
    expect(g.police.heat).toBe(0);
    expect(g.down).toBeNull();
  });

  it("the fine never takes more than you have", () => {
    const g = emptyGame();
    g.cash = 120;
    g.police.crime(4);
    g.busted();
    expect(g.cash).toBe(0);
  });

  it("wasted: a hospital bill and a hospital respawn", () => {
    const g = emptyGame();
    g.cash = 1000;
    g.wasted();
    expect(g.cash).toBe(800);
    run(g, 151);
    expect([g.hero.x, g.hero.z]).toEqual(g.hospital);
  });

  it("controls are dead while down", () => {
    const g = new Game();
    g.busted();
    const x = g.hero.x;
    run(g, 60, { buttons: ENTER | UP, x: 1, y: 1 });
    expect(g.hero.x).toBeCloseTo(x, 5);
    expect(g.hero.state).toBe("foot");
  });

  it("a car out of health blows up; the player inside is wasted", () => {
    const g = emptyGame();
    const c = place(g.cars[0], g.hero.x - 3, g.hero.z, 0);
    enterCar(g);
    c.health = 0;
    const types = run(g, 1).map((e) => e.type);
    expect(c.wrecked).toBeGreaterThan(0);
    expect(types).toContain("explode");
    expect(types).toContain("wasted");
    expect(g.cam.shake).toBeGreaterThan(0.5);
  });

  it("a crime counts once even if its event stays queued for several ticks", () => {
    // The HUD drains events once per rendered frame, and a frame can run several
    // ticks: a hijack still in the queue must not be charged again each tick.
    const g = emptyGame();
    const c = g.cars[5];
    g.traffic.spawn(c, 0, 4, 4, 9, 0);
    g.hero.x = c.x;
    g.hero.z = c.z - 2.5;
    g.step(press(ENTER));
    for (let i = 0; i < 4; i++) g.step(NONE);
    expect(g.events.filter((e) => e.type === "hijack")).toHaveLength(1);
    expect(g.police.heat).toBeCloseTo(CRIME.hijack);
  });

  it("wrecking a cop car nearby is a crime", () => {
    const g = emptyGame();
    const cop = g.cars.find((c) => c.police)!;
    place(cop, g.hero.x + 8, g.hero.z, 0);
    cop.health = -1;
    run(g, 1);
    expect(g.police.heat).toBeCloseTo(CRIME.wreckCop);
  });

  it("running someone over in your car is a crime", () => {
    const g = emptyGame();
    const c = place(g.cars[0], g.hero.x - 3, g.hero.z, 0);
    enterCar(g);
    const p = g.peds.list[0];
    expect(g.peds.spawnNear(p, 0, 60)).toBe(true);
    // Line the car up on the walker, 3 m away at 15 m/s: too close to dive aside.
    const h = Math.atan2(p.x - c.x, p.z - c.z);
    place(c, p.x - Math.sin(h) * 3, p.z - Math.cos(h) * 3, h, 15);
    const spy = vi.spyOn(g.police, "crime");
    const events = run(g, 30, press(UP));
    const splat = events.find((e) => e.type === "splat")!;
    expect(splat.by).toBe("player");
    expect(spy).toHaveBeenCalledWith(CRIME.runOver);
    expect(p.state).toBe("dead");
  });
});

it("Traffic is re-exported for police", () => expect(Traffic).toBeTypeOf("function"));
