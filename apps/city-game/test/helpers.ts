import { type City } from "../src/city";
import { Game, type GameEvent } from "../src/game";
import type { Sample } from "../src/input";
import type { Car } from "../src/physics";

export const NONE: Sample = { buttons: 0, x: 0, y: 0 };

/** The same city with every solid removed: open tarmac for physics tests. */
export function openCity(city: City): City {
  return { ...city, cells: new Map() };
}

/** A game with no traffic, people or parked cars except the ones a test places. */
export function emptyGame(seed = 2026): Game {
  const g = new Game(seed);
  for (const c of g.cars) {
    c.active = false;
    c.driver = "none";
  }
  g.traffic.target = 0;
  g.traffic.plans.fill(null);
  g.peds.target = 0;
  for (const p of g.peds.list) p.state = "gone";
  return g;
}

/**
 * Step `ticks` ticks, draining events after each one, and return them.
 * (The real HUD drains once per rendered frame, which can span several
 * ticks; see the "queued events" tests.)
 */
export function run(g: Game, ticks: number, input: Sample | ((t: number) => Sample) = NONE): GameEvent[] {
  const out: GameEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    g.step(typeof input === "function" ? input(i) : input);
    out.push(...g.events.splice(0));
  }
  return out;
}

export function place(c: Car, x: number, z: number, h = 0, v = 0): Car {
  Object.assign(c, { x, z, h, vx: Math.sin(h) * v, vz: Math.cos(h) * v, w: 0, active: true, health: 100, wrecked: 0, throttle: 0, steer: 0, handbrake: false });
  return c;
}
