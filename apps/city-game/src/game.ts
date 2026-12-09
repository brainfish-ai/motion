/**
 * The simulation: a fixed 60 Hz step over the player, cars and (later)
 * traffic, people and police. Pure state plus a seeded RNG, so the same seed
 * and input log replay the same run. Rendering reads this state once per
 * frame (see `render.ts`).
 */
import { BLOCK, LANE, N, ROAD, SIZE, generateCity, type City } from "./city";
import { BRAKE, DOWN, ENTER, HORN, LEFT, RIGHT, RUN, UP, type Sample } from "./input";
import { DT, collideCarWorld, collideCars, forwardSpeed, makeCar, pushOut, pushOutOfCar, speed, stepCar, type Car } from "./physics";
import { Peds } from "./peds";
import { Missions } from "./missions";
import { CRIME, Police } from "./police";
import { Rng } from "./rng";
import { Fx } from "./fx";
import { POOLS } from "./scene";
import { Traffic } from "./traffic";

export type PlayerState = "foot" | "entering" | "driving" | "exiting";

export interface Walker {
  x: number;
  z: number;
  h: number;
  vx: number;
  vz: number;
  /** Walk cycle phase, radians. */
  phase: number;
}

export interface Hero extends Walker {
  state: PlayerState;
  car: Car | null;
  /** Seconds into entering/exiting. */
  t: number;
  fromX: number;
  fromZ: number;
}

export interface Camera {
  x: number;
  z: number;
  height: number;
  shake: number;
}

export interface GameEvent {
  type: "enter" | "exit" | "crash" | "radio" | "splat" | "hijack" | "busted" | "wasted" | "explode" | "stars" | "toast" | "mission" | "checkpoint" | "horn";
  text?: string;
  strength?: number;
  x?: number;
  z?: number;
  by?: "player" | "police" | "traffic";
}

export interface Splat {
  x: number;
  z: number;
  h: number;
  tick: number;
}

export const STATIONS = [
  "NEON 88.1 · synthwave after dark",
  "KGRD 1290 · talk, traffic and complaints",
  "BASS DISTRICT 104.9 · low end all night",
  "HEAVY ROTATION 97.3 · guitars, loud",
  "MOTION FM 101.1 · city pop forever",
  "STATIC 76.0 · nothing but noise",
];

const PED_RADIUS = 0.42;

export class Game {
  readonly city: City;
  readonly rng: Rng;
  tick = 0;
  readonly cars: Car[] = [];
  readonly hero: Hero;
  readonly cam: Camera;
  events: GameEvent[] = [];
  readonly traffic: Traffic;
  readonly peds: Peds;
  readonly splats: Splat[] = [];
  readonly police: Police;
  readonly missions: Missions;
  readonly fx: Fx;
  horn = false;
  /** Pending respawn after busted or wasted. */
  down: { until: number; at: [number, number] } | null = null;
  cash = 0;
  /** Current mission objective for the HUD (missions fill this in). */
  missionText?: () => string;
  /** Where you wake up after being busted (police station steps) or wasted (hospital). */
  readonly jail: [number, number] = [2 * BLOCK + ROAD / 2 + 2, 6 * BLOCK + ROAD / 2 + 2];
  readonly hospital: [number, number] = [6 * BLOCK + ROAD / 2 + 2, 2 * BLOCK + ROAD / 2 + 2];
  private lastStars = 0;
  private lastCopHit = -1000;
  private prevButtons = 0;
  private station = 0;

  constructor(readonly seed = 2026) {
    this.city = generateCity(seed);
    this.rng = new Rng(seed ^ 0x9e3779b9);
    this.fx = new Fx(seed);
    for (let i = 0; i < POOLS.cars; i++) this.cars.push(makeCar(i, `car${i}`, false));
    for (let i = 0; i < POOLS.police; i++) this.cars.push(makeCar(POOLS.cars + i, `cop${i}`, true));
    // Start on the sidewalk by a junction near the middle of town, a car at the curb.
    const sx = 4 * BLOCK + ROAD / 2 + 2;
    const sz = 4 * BLOCK + ROAD / 2 + 9;
    this.hero = { x: sx, z: sz, h: Math.PI / 2, vx: 0, vz: 0, phase: 0, state: "foot", car: null, t: 0, fromX: 0, fromZ: 0 };
    this.cam = { x: sx, z: sz, height: 21, shake: 0 };
    this.park(this.cars[0], 4 * BLOCK + ROAD / 2 - 1.5, sz + 1, Math.PI);
    this.parkAround(12);
    this.traffic = new Traffic(this);
    this.peds = new Peds(this);
    this.police = new Police(this);
    this.missions = new Missions(this);
    this.missionText = () => this.missions.text();
    for (let i = 0; i < 26; i++) {
      const c = this.cars.find((q) => !q.active && !q.police);
      if (c) this.traffic.spawnNear(c, 16, 118);
    }
    for (let i = 0; i < 34; i++) {
      const p = this.peds.list.find((q) => q.state === "gone");
      if (p) this.peds.spawnNear(p, 4, 90);
    }
  }

  /** Put a car at the curb, engine off. */
  park(c: Car, x: number, z: number, h: number): void {
    Object.assign(c, { x, z, h, vx: 0, vz: 0, w: 0, active: true, driver: "none", throttle: 0, steer: 0, health: 100, wrecked: 0 });
  }

  private parkAround(count: number) {
    let placed = 0;
    for (let i = 1; placed < count && i < POOLS.cars; i++) {
      const vertical = this.rng.chance(0.5);
      const k = this.rng.int(N + 1);
      const s = this.rng.int(N);
      const along = s * BLOCK + ROAD / 2 + 4 + this.rng.range(0, BLOCK - ROAD - 8);
      const side = this.rng.chance(0.5) ? 1 : -1;
      const off = k * BLOCK + side * (ROAD / 2 - 1.5);
      const h = vertical ? (side > 0 ? Math.PI : 0) : side > 0 ? Math.PI / 2 : -Math.PI / 2;
      const [x, z] = vertical ? [off, along] : [along, off];
      if (x < 0 || x > SIZE || z < 0 || z > SIZE) continue;
      this.park(this.cars[i], x, z, h);
      placed++;
    }
  }

  /** Advance one fixed tick with this tick's input. */
  step(input: Sample): void {
    // Events stay queued until the HUD drains them once per rendered frame,
    // which can be several ticks later: only this tick's events are new.
    const fresh = this.events.length;
    // Busted or wasted: a beat on the scene before the respawn; controls are dead.
    if (this.down) {
      if (this.tick >= this.down.until) {
        const at = this.down.at;
        this.down = null;
        this.respawn(at);
      } else input = { buttons: 0, x: 0, y: 0 };
    }
    const pressed = input.buttons & ~this.prevButtons;
    this.prevButtons = input.buttons;
    const hero = this.hero;

    if (pressed & ENTER) this.toggleCar();
    /** Horn: held in a car, people jump out of the way. */
    this.horn = (input.buttons & HORN) !== 0 && this.hero.state === "driving";
    if (this.horn && pressed & HORN) this.events.push({ type: "horn" });
    if (this.horn && this.tick % 20 === 0) this.peds.scare(this.hero.x, this.hero.z, 14, 2);

    if (hero.state === "foot") this.stepOnFoot(input);
    else if (hero.state === "entering" || hero.state === "exiting") this.stepDoor();

    this.traffic.step(DT);
    this.police.step();
    for (const c of this.cars) {
      if (!c.active) continue;
      if (c === hero.car && hero.state === "driving") {
        const steer = Math.abs(input.x) > 0 ? input.x : (input.buttons & RIGHT ? 1 : 0) - (input.buttons & LEFT ? 1 : 0);
        c.steer = steer;
        c.throttle = Math.abs(input.y) > 0 ? input.y : (input.buttons & UP ? 1 : 0) - (input.buttons & DOWN ? 1 : 0);
        c.handbrake = (input.buttons & BRAKE) !== 0;
      } else if (c.driver === "none") {
        c.throttle = 0;
        c.steer = 0;
        c.handbrake = true;
      }
      stepCar(c, this.city);
    }
    for (let i = 0; i < this.cars.length; i++) {
      const a = this.cars[i];
      if (!a.active) continue;
      for (let j = i + 1; j < this.cars.length; j++) {
        const b = this.cars[j];
        if (!b.active) continue;
        if (Math.abs(a.x - b.x) > 6 || Math.abs(a.z - b.z) > 6) continue;
        const [ax0, az0, bx0, bz0] = [a.x, a.z, b.x, b.z];
        const hit = collideCars(a, b);
        if (hit >= 0 && (a.x !== ax0 || b.x !== bx0 || a.z !== az0 || b.z !== bz0)) {
          // A shove can push a car into a wall: settle both against the world straight away.
          collideCarWorld(a, this.city);
          collideCarWorld(b, this.city);
        }
        const mine = hero.car && hero.state === "driving" && (a === hero.car || b === hero.car);
        if (mine && hit > 4 && (a.police || b.police) && this.tick - this.lastCopHit > 90) {
          // Only the rammer commits the crime: being rammed by a cop is not one.
          const cop = a.police ? a : b;
          if (speed(hero.car!) > speed(cop)) {
            this.lastCopHit = this.tick;
            this.police.crime(CRIME.hitCop * Math.min(1, hit / 10));
          }
        }
        if (hit > 6) {
          this.peds.scare((a.x + b.x) / 2, (a.z + b.z) / 2, 16, 3);
          for (const c of [a, b]) if (c.driver === "ai") this.traffic.panic(c, 3);
        }
      }
    }
    this.peds.step();
    this.wrecks();
    this.missions.step();
    this.fx.step(this.cars, this.tick);
    for (const e of this.events.slice(fresh)) {
      if (e.type === "hijack") {
        const seen = this.police.cops.some((c) => Math.hypot(c.x - hero.x, c.z - hero.z) < 60);
        this.police.crime(seen ? CRIME.hijackSeen : CRIME.hijack);
      }
      if (e.type === "splat" && e.by === "player") this.police.crime(CRIME.runOver);
      if (e.type === "splat" && e.x !== undefined && e.z !== undefined) {
        this.splats.push({ x: e.x, z: e.z, h: this.rng.range(0, Math.PI), tick: this.tick });
        if (this.splats.length > POOLS.splats) this.splats.shift();
      }
    }
    if (hero.car) {
      hero.x = hero.car.x;
      hero.z = hero.car.z;
      hero.h = hero.car.h;
      hero.vx = hero.car.vx;
      hero.vz = hero.car.vz;
      if (hero.car.impact > 5) {
        this.cam.shake = Math.min(1, this.cam.shake + hero.car.impact / 25);
        this.events.push({ type: "crash", strength: hero.car.impact });
      }
    }
    if (this.police.stars !== this.lastStars) {
      this.lastStars = this.police.stars;
      this.events.push({ type: "stars", strength: this.police.stars });
    }
    this.stepCamera();
    this.tick++;
  }

  /** Cars out of health catch fire and blow; a player inside is wasted. */
  private wrecks() {
    const hero = this.hero;
    for (const c of this.cars) {
      if (!c.active || c.wrecked || c.health > 0) continue;
      c.wrecked = this.tick;
      c.driver = c === hero.car ? c.driver : "none";
      this.events.push({ type: "explode", x: c.x, z: c.z });
      this.fx.explode(c.x, c.z);
      this.peds.scare(c.x, c.z, 22, 4);
      const d = Math.hypot(c.x - hero.x, c.z - hero.z);
      this.cam.shake = Math.min(1, this.cam.shake + Math.max(0, 1 - d / 40));
      if (c.police && d < 20) this.police.crime(CRIME.wreckCop);
      if (c === hero.car && hero.state === "driving") this.wasted();
    }
  }

  private respawn(at: [number, number]) {
    const hero = this.hero;
    if (hero.car) hero.car.driver = "none";
    Object.assign(hero, { state: "foot", car: null, x: at[0], z: at[1], vx: 0, vz: 0, h: 0, t: 0 });
    this.cam.x = at[0];
    this.cam.z = at[1];
    this.police.reset();
  }

  busted(): void {
    if (this.down) return;
    this.missions.fail("JOB FAILED");
    const fine = Math.min(this.cash, 50 * Math.max(1, this.police.stars) * 10);
    this.cash -= fine;
    this.events.push({ type: "busted", strength: fine });
    this.down = { until: this.tick + 120, at: this.jail };
  }

  wasted(): void {
    if (this.down) return;
    this.missions.fail("JOB FAILED");
    const bill = Math.min(this.cash, 200);
    this.cash -= bill;
    this.events.push({ type: "wasted", strength: bill });
    this.down = { until: this.tick + 150, at: this.hospital };
  }

  private stepOnFoot(input: Sample) {
    const hero = this.hero;
    let mx = input.x;
    let mz = -input.y;
    const len = Math.hypot(mx, mz);
    const run = input.buttons & RUN ? 9 : 6;
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    const k = 1 - Math.exp(-14 * DT);
    hero.vx += (mx * run - hero.vx) * k;
    hero.vz += (mz * run - hero.vz) * k;
    hero.x += hero.vx * DT;
    hero.z += hero.vz * DT;
    if (len > 0.1) {
      const target = Math.atan2(mx, mz);
      let d = target - hero.h;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      hero.h += d * Math.min(1, 16 * DT);
    }
    hero.phase += speed(hero) * DT * 2.2;
    const hit = pushOut(this.city, hero.x, hero.z, PED_RADIUS);
    if (hit) {
      hero.x += hit.nx * hit.d;
      hero.z += hit.nz * hit.d;
    }
    // Cars shove people out of the way (running people over comes with peds).
    for (const c of this.cars) {
      if (!c.active) continue;
      const push = pushOutOfCar(c, hero.x, hero.z, PED_RADIUS);
      if (push) {
        hero.x += push.nx * push.d;
        hero.z += push.nz * push.d;
        // Not into a wall behind them, either.
        const wall = pushOut(this.city, hero.x, hero.z, PED_RADIUS);
        if (wall) {
          hero.x += wall.nx * wall.d;
          hero.z += wall.nz * wall.d;
        }
      }
    }
  }

  /** The closest usable car within reach of the hero, if any. */
  nearestCar(reach = 4.5): Car | null {
    let best: Car | null = null;
    let bd = reach;
    for (const c of this.cars) {
      if (!c.active || c.wrecked) continue;
      const d = Math.hypot(c.x - this.hero.x, c.z - this.hero.z);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  /** Driver's door (left side) of a car. */
  door(c: Car, side = 1): [number, number] {
    return [c.x + Math.cos(c.h) * 1.55 * side, c.z - Math.sin(c.h) * 1.55 * side];
  }

  private toggleCar() {
    const hero = this.hero;
    if (hero.state === "foot") {
      const c = this.nearestCar();
      if (!c) return;
      if (c.driver === "ai") {
        // Hijack: the driver bails out and runs.
        const [dx, dz] = this.door(c, 1);
        this.peds.eject(dx, dz);
        this.traffic.plans[c.id] = null;
        this.events.push({ type: "hijack", x: c.x, z: c.z });
      }
      c.driver = "none";
      hero.state = "entering";
      hero.car = c;
      hero.t = 0;
      hero.fromX = hero.x;
      hero.fromZ = hero.z;
    } else if (hero.state === "driving" && hero.car && Math.abs(forwardSpeed(hero.car)) < 9) {
      const c = hero.car;
      let [x, z] = this.door(c, 1);
      if (pushOut(this.city, x, z, PED_RADIUS)) [x, z] = this.door(c, -1);
      c.driver = "none";
      hero.state = "exiting";
      hero.t = 0;
      hero.fromX = x;
      hero.fromZ = z;
      this.events.push({ type: "exit" });
    }
  }

  private stepDoor() {
    const hero = this.hero;
    const c = hero.car!;
    hero.t += DT;
    if (hero.state === "entering") {
      const [dx, dz] = this.door(c, 1);
      const k = Math.min(1, hero.t / 0.3);
      hero.x = hero.fromX + (dx - hero.fromX) * k;
      hero.z = hero.fromZ + (dz - hero.fromZ) * k;
      hero.h = Math.atan2(c.x - hero.x, c.z - hero.z);
      hero.phase += DT * 14;
      if (hero.t >= 0.3) {
        hero.state = "driving";
        c.driver = "player";
        c.handbrake = false;
        this.station = (this.station + 1 + this.rng.int(STATIONS.length - 1)) % STATIONS.length;
        this.events.push({ type: "enter" }, { type: "radio", text: STATIONS[this.station] });
      }
    } else {
      hero.x = hero.fromX;
      hero.z = hero.fromZ;
      hero.h = c.h;
      hero.vx = hero.vz = 0;
      if (hero.t >= 0.15) {
        hero.state = "foot";
        hero.car = null;
      }
    }
  }

  private stepCamera() {
    const hero = this.hero;
    const cam = this.cam;
    const v = speed(hero);
    const look = hero.state === "driving" ? 0.55 : 0.25;
    const tx = hero.x + hero.vx * look;
    const tz = hero.z + hero.vz * look;
    const kp = 1 - Math.exp(-5 * DT);
    cam.x += (tx - cam.x) * kp;
    cam.z += (tz - cam.z) * kp;
    const want = hero.state === "driving" ? Math.min(58, 30 + v * 0.8) : 21;
    cam.height += (want - cam.height) * (1 - Math.exp(-1.6 * DT));
    cam.shake *= Math.exp(-5 * DT);
  }

  /** A compact snapshot for tests and the HUD. */
  snapshot() {
    const h = this.hero;
    return {
      tick: this.tick,
      x: h.x,
      z: h.z,
      state: h.state,
      speed: speed(h),
      car: h.car?.rig ?? null,
      nearestCar: this.nearestCar(1e9)?.rig ?? null,
      traffic: this.cars.filter((c) => c.active && c.driver === "ai").length,
      trafficMiles: this.cars.reduce((a, c) => a + (c.active && c.driver === "ai" ? speed(c) : 0), 0),
      people: this.peds.list.filter((p) => p.state !== "gone" && p.state !== "dead").length,
      stars: this.police.stars,
      cops: this.police.cops.length,
      cash: this.cash,
      job: this.missions.job?.kind ?? null,
      jobsDone: this.missions.done,
      nearestCarDistance: (() => {
        const c = this.nearestCar(1e9);
        return c ? Math.hypot(c.x - h.x, c.z - h.z) : Infinity;
      })(),
    };
  }
}

export { LANE };
