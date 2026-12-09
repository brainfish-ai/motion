import { describe, expect, it } from "vitest";
import { BLOCK, generateCity, LANE } from "../src/city";
import { CAR, collideCars, DT, forwardSpeed, makeCar, pushOut, speed, stepCar, type Car } from "../src/physics";
import { openCity, place } from "./helpers";

const city = generateCity(2026);
const open = openCity(city);

function drive(c: Car, ticks: number, controls: Partial<Pick<Car, "throttle" | "steer" | "handbrake">>, where = open) {
  for (let i = 0; i < ticks; i++) {
    Object.assign(c, controls);
    stepCar(c, where);
  }
}

const car = (h = 0, v = 0) => place(makeCar(0, "car0", false), 200, 200, h, v);

describe("car physics", () => {
  it("starts parked and inactive at full health", () => {
    const c = makeCar(3, "car3", true);
    expect(c).toMatchObject({ id: 3, rig: "car3", police: true, active: false, health: 100, driver: "none", wrecked: 0 });
    expect(speed(c)).toBe(0);
  });

  it("accelerates along its heading under throttle", () => {
    const c = car(0);
    drive(c, 60, { throttle: 1 });
    expect(c.z).toBeGreaterThan(205);
    expect(Math.abs(c.x - 200)).toBeLessThan(1e-6);
    expect(forwardSpeed(c)).toBeGreaterThan(10);
    const east = car(Math.PI / 2);
    drive(east, 60, { throttle: 1 });
    expect(east.x).toBeGreaterThan(205);
  });

  it("tops out at the car's top speed", () => {
    const c = car(0);
    drive(c, 60 * 30, { throttle: 1 });
    expect(forwardSpeed(c)).toBeLessThanOrEqual(CAR.top);
    expect(forwardSpeed(c)).toBeGreaterThan(CAR.top * 0.6);
  });

  it("brakes harder than it coasts, then reverses slowly", () => {
    const coast = car(0, 20);
    const brake = car(0, 20);
    drive(coast, 30, { throttle: 0 });
    drive(brake, 30, { throttle: -1 });
    expect(forwardSpeed(brake)).toBeLessThan(forwardSpeed(coast) - 5);
    drive(brake, 60 * 8, { throttle: -1 });
    expect(forwardSpeed(brake)).toBeLessThan(0);
    // The cap is checked before the step, so it can overshoot by one tick of acceleration.
    expect(forwardSpeed(brake)).toBeGreaterThanOrEqual(-CAR.topReverse - CAR.reverse * DT);
  });

  it("coasts to a stop with drag", () => {
    const c = car(0, 15);
    drive(c, 60 * 30, { throttle: 0 });
    expect(speed(c)).toBeLessThan(0.05);
  });

  it("steers right (toward -x when heading +z) and needs speed to turn", () => {
    const still = car(0);
    drive(still, 60, { steer: 1 });
    expect(still.h).toBeCloseTo(0, 6);
    const c = car(0, 12);
    drive(c, 40, { steer: 1, throttle: 0.3 });
    expect(c.h).toBeLessThan(-0.3);
    expect(c.x).toBeLessThan(200);
    const left = car(0, 12);
    drive(left, 40, { steer: -1, throttle: 0.3 });
    expect(left.h).toBeGreaterThan(0.3);
  });

  it("inverts steering in reverse, like a real car", () => {
    const fwd = car(0, 6);
    const rev = car(0, -6);
    drive(fwd, 20, { steer: 1 });
    drive(rev, 20, { steer: 1 });
    expect(Math.sign(fwd.h)).toBe(-Math.sign(rev.h));
  });

  it("slides with the handbrake: less grip, more slip, more rotation", () => {
    const grip = car(0, 20);
    const drift = car(0, 20);
    drive(grip, 30, { steer: 1, throttle: 0 });
    drive(drift, 30, { steer: 1, throttle: 0, handbrake: true });
    expect(drift.slip).toBeGreaterThan(grip.slip);
    expect(Math.abs(drift.h)).toBeGreaterThan(Math.abs(grip.h));
  });

  it("leans into corners and pitches under throttle", () => {
    const c = car(0, 15);
    drive(c, 30, { steer: 1, throttle: 1 });
    expect(Math.abs(c.roll)).toBeGreaterThan(0.5);
    expect(c.pitch).toBeLessThan(0);
  });

  it("ignores the throttle once wrecked", () => {
    const c = car(0);
    c.wrecked = 1;
    drive(c, 60, { throttle: 1 });
    expect(speed(c)).toBe(0);
    expect(c.handbrake).toBe(true);
  });

  it("is deterministic", () => {
    const a = car(0.3, 5);
    const b = car(0.3, 5);
    const input = (i: number) => ({ throttle: Math.sin(i / 20), steer: Math.cos(i / 13), handbrake: i % 50 < 10 });
    for (let i = 0; i < 600; i++) {
      Object.assign(a, input(i));
      Object.assign(b, input(i));
      stepCar(a, city);
      stepCar(b, city);
    }
    expect([a.x, a.z, a.h, a.vx, a.vz]).toEqual([b.x, b.z, b.h, b.vx, b.vz]);
  });
});

describe("collisions", () => {
  const b = city.buildings.find((q) => q.x1 - q.x0 > 10 && q.z1 - q.z0 > 10)!;

  it("pushOut finds no hit in open space and an outward normal near a wall", () => {
    // Middle of a junction is always open road.
    expect(pushOut(city, 4 * BLOCK, 4 * BLOCK, 1)).toBeNull();
    const hit = pushOut(city, b.x0 - 0.3, (b.z0 + b.z1) / 2, 1)!;
    expect(hit).not.toBeNull();
    expect(hit.nx).toBeCloseTo(-1);
    expect(hit.d).toBeCloseTo(0.7);
  });

  it("pushOut leaves a rectangle by its nearest edge from inside", () => {
    const hit = pushOut(city, b.x0 + 0.5, (b.z0 + b.z1) / 2, 1)!;
    expect(hit.nx).toBe(-1);
    expect(hit.d).toBeCloseTo(1.5);
  });

  it("a car driven into a building bounces off, records the impact and takes damage", () => {
    const c = place(makeCar(0, "car0", false), b.x0 - 6, (b.z0 + b.z1) / 2, Math.PI / 2, 22);
    let impact = 0;
    for (let i = 0; i < 60; i++) {
      stepCar(c, city);
      impact = Math.max(impact, c.impact);
    }
    expect(c.x).toBeLessThan(b.x0);
    expect(impact).toBeGreaterThan(15);
    expect(c.health).toBeLessThan(100);
    expect(c.vx).toBeLessThan(1);
  });

  it("a gentle nudge does no damage", () => {
    const c = place(makeCar(0, "car0", false), b.x0 - 3, (b.z0 + b.z1) / 2, Math.PI / 2, 3);
    for (let i = 0; i < 60; i++) stepCar(c, city);
    expect(c.health).toBe(100);
  });

  it("separates overlapping cars, police are heavier, hard hits hurt both", () => {
    const a = place(makeCar(0, "car0", false), 200, 200, 0, 15);
    const cop = place(makeCar(1, "cop0", true), 200, 200 + 2 * CAR.halfL - 0.4, 0, 0);
    const before = { a: a.z, cop: cop.z };
    const rel = collideCars(a, cop);
    expect(rel).toBeGreaterThan(7);
    expect(cop.z - before.cop).toBeGreaterThan(0);
    expect(before.a - a.z).toBeGreaterThan(0);
    expect(cop.z - before.cop).toBeLessThan(before.a - a.z);
    expect(a.health).toBeLessThan(100);
    expect(cop.health).toBeLessThan(100);
    expect(a.health).toBeLessThan(cop.health);
    expect(a.impact).toBe(rel);
  });

  it("cars that are apart don't interact", () => {
    const a = place(makeCar(0, "car0", false), 200, 200, 0, 10);
    const o = place(makeCar(1, "car1", false), 200 + LANE * 3, 200, 0, 0);
    expect(collideCars(a, o)).toBe(0);
    expect(a.vz).toBe(10);
  });
});

it("DT is a 60 Hz step", () => expect(DT).toBeCloseTo(1 / 60));
