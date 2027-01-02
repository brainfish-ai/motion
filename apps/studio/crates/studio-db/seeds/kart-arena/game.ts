// Kart Arena: a short race against three rivals on circuits read from the scene.
//
// Karts are arcade vehicles in the ground plane: grip pulls the velocity round
// to where the nose points, a drift lets it slide and charges a boost, and
// bumps and barriers trade momentum. The rivals and the agent drive through the
// same steer, gas and drift controls the player has.

import {
  clamp,
  damp,
  defineGame,
  lerp,
  rng,
  smooth,
  type CameraPose,
  type Entity,
  type GameContext,
  type GameEvent,
  type GameInstance,
  type Inspect,
  type Pose,
  type Rng,
  type RunResult,
  type Skill,
  type StepInput,
  type Vec3,
  type VirtualInput,
} from "@motion-sdk/game";

import { AGENT_STYLES, CONFIG, PACE, PLAYER, RIVALS, type Difficulty, type DriverStyle } from "./config";
import {
  Circuit,
  CIRCUITS,
  GANTRY_HEIGHT,
  KART_RIG,
  pieceId,
  POOLS,
  poolIds,
  readLevel,
  ROAD_LAYERS,
  roadPieces,
  wrapAngle,
  type LevelLayout,
  type Loose,
  type RoadPieces,
} from "./track";
import { buildKartHud, ordinal, raceTime } from "./ui";

const TRACKS = ["meadow", "canyon"];
const TO_DEG = 180 / Math.PI;
const COUNTDOWN = 3;
const GRID: [number, number][] = [
  [-2.4, -1.8],
  [-3.6, 1.8],
  [-5.6, -1.8],
  [-6.8, 1.8],
];
const PIECE_KINDS: (keyof RoadPieces)[] = ["road", "left", "right", "dash"];
const KART_PARTS = ["wheel_fl", "wheel_fr", "flame_l", "flame_r"];

interface Controls {
  /** -1 left to 1 right. */
  steer: number;
  /** 1 accelerates, -1 brakes. */
  gas: number;
  drift: boolean;
}

type Phase = "intro" | "countdown" | "racing" | "finished";

const idle = (): Controls => ({ steer: 0, gas: 0, drift: false });

interface Mind {
  style: DriverStyle;
  controls: Controls;
  wait: number;
  wander: number;
  rng: Rng;
}

const mind = (style: DriverStyle, random: Rng): Mind => ({ style, controls: idle(), wait: 0, wander: 0, rng: random });

interface Tune {
  topSpeed: number;
  acceleration: number;
  grip: number;
  handling: number;
  mass: number;
  radius: number;
}

interface Kart {
  id: string;
  name: string;
  color: string;
  you: boolean;
  tune: Tune;
  mind: Mind;
  x: number;
  z: number;
  heading: number;
  vx: number;
  vz: number;
  px: number;
  pz: number;
  pheading: number;
  steer: number;
  drift: -1 | 0 | 1;
  charge: number;
  boost: number;
  /** Seconds since the drift hop. */
  hop: number;
  onPad: string | null;
  index: number;
  s: number;
  lat: number;
  /** Metres driven past the start line, negative on the grid. */
  progress: number;
  lapsDone: number;
  lapStart: number;
  lapTimes: number[];
  finished: number | null;
  stuck: number;
  wrong: number;
  drafting: boolean;
  /** When the gas was first touched during the countdown. */
  launched: number | null;
  puff: number;
}

interface Puff {
  x: number;
  y: number;
  z: number;
  age: number;
}

interface Tumble {
  loose: Loose;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  tilt: number;
  spin: number;
  yaw: number;
  live: boolean;
}

const speedOf = (k: Kart) => Math.hypot(k.vx, k.vz);
const forwardSpeed = (k: Kart) => k.vx * Math.sin(k.heading) + k.vz * Math.cos(k.heading);

class KartRace implements GameInstance {
  readonly #entities: readonly Entity[];
  readonly #touch: boolean;
  readonly #seed: number;
  readonly #skill: Skill;
  #difficulty: Difficulty;
  #trackNumber: number;
  #layout!: LevelLayout;
  #circuit!: Circuit;
  #karts: Kart[] = [];
  #you!: Kart;
  #agent!: Mind;
  #phase: Phase = "intro";
  #time = 0;
  #phaseTime = 0;
  /** Seconds since GO. */
  #clock = 0;
  #events: GameEvent[] = [];
  #call: { text: string; sub?: string; tone: "neutral" | "good" | "warn" | "bad" | "accent"; id: string; until: number } | null = null;
  #ahead = new Map<string, boolean>();
  #bumpAt = new Map<string, number>();
  #offTrack = 0;
  #bumps = 0;
  #drifts = 0;
  #position = 1;
  #passAt = -9;
  #superLap = -1;
  #padHits = 0;
  #tumbles: Tumble[] = [];
  #puffs: Puff[] = [];
  #nextPuff = 0;
  #camYaw = 0;
  #camFov = 55;
  #camera: CameraPose = { position: [0, 8, -10], target: [0, 0, 0], fov: 55 };
  #previousCamera: CameraPose = { position: [0, 8, -10], target: [0, 0, 0], fov: 55 };
  #shake = 0;
  /** The road and hidden levels have been written into the pose. */
  #staged = false;

  constructor({ entities, seed, options, touch, skill }: GameContext) {
    this.#entities = entities;
    this.#touch = touch;
    this.#seed = seed;
    this.#skill = skill;
    this.#difficulty = options.difficulty && options.difficulty in PACE ? (options.difficulty as Difficulty) : "racer";
    this.#trackNumber = Math.max(0, TRACKS.indexOf(options.track ?? ""));
    this.#reset();
  }

  setOptions(options: Record<string, string>): void {
    if (options.difficulty && options.difficulty in PACE) this.#difficulty = options.difficulty as Difficulty;
    const track = TRACKS.indexOf(options.track ?? "");
    if (track >= 0 && track !== this.#trackNumber) {
      this.#trackNumber = track;
      this.#reset();
    }
  }

  // Setting up --------------------------------------------------------------

  #reset(): void {
    const layout = readLevel(this.#entities, this.#trackNumber);
    this.#layout = layout;
    this.#circuit = new Circuit(layout.gates, layout.pieces.road || CIRCUITS[this.#trackNumber]!.pieces);
    const entity = (id: string) => this.#entities.find((e) => e.id === id);
    const drivers = [
      { id: RIVALS[1]!.id, rival: RIVALS[1]! },
      { id: RIVALS[2]!.id, rival: RIVALS[2]! },
      { id: RIVALS[0]!.id, rival: RIVALS[0]! },
      { id: PLAYER.id, rival: null },
    ].filter(({ id }) => id === PLAYER.id || this.#entities.length === 0 || entity(id)?.visible);
    const random = rng(this.#seed * 7919 + this.#trackNumber);
    this.#karts = drivers.map(({ id, rival }, slot): Kart => {
      const e = entity(id);
      const params = e?.controller?.params ?? {};
      const [back, side] = GRID[slot]!;
      const spot = this.#circuit.point(back, side);
      const located = this.#circuit.locate(spot.x, spot.z);
      const style = rival ? rival.style : AGENT_STYLES[this.#skill];
      return {
        id,
        name: rival?.name ?? PLAYER.name,
        color: rival?.color ?? PLAYER.color,
        you: !rival,
        tune: {
          topSpeed: params.topSpeed ?? CONFIG.topSpeed,
          acceleration: params.acceleration ?? CONFIG.acceleration,
          grip: params.grip ?? CONFIG.grip,
          handling: params.handling ?? CONFIG.handling,
          mass: e?.rigidBody?.mass ?? 150,
          radius: ((e?.collider?.size?.[0] ?? 1.4) * (e?.scale[0] ?? 1)) / 2,
        },
        mind: mind(style, rng(this.#seed * 131 + slot * 17 + this.#trackNumber)),
        x: spot.x,
        z: spot.z,
        heading: spot.yaw,
        vx: 0,
        vz: 0,
        px: spot.x,
        pz: spot.z,
        pheading: spot.yaw,
        steer: 0,
        drift: 0,
        charge: 0,
        boost: 0,
        hop: 9,
        onPad: null,
        index: located.index,
        s: located.s,
        lat: located.lat,
        progress: back,
        lapsDone: 0,
        lapStart: 0,
        lapTimes: [],
        finished: null,
        stuck: 0,
        wrong: 0,
        drafting: false,
        launched: null,
        puff: random.next() * 0.05,
      };
    });
    this.#you = this.#karts.find((k) => k.you)!;
    this.#agent = this.#you.mind;
    this.#tumbles = layout.loose.map((loose) => ({ loose, x: loose.x, y: loose.y, z: loose.z, vx: 0, vy: 0, vz: 0, tilt: 0, spin: 0, yaw: loose.yaw, live: false }));
    this.#puffs = Array.from({ length: POOLS.dust }, () => ({ x: 0, y: -5, z: 0, age: 9 }));
    this.#ahead = new Map(this.#karts.filter((k) => !k.you).map((k) => [k.id, true]));
    this.#bumpAt.clear();
    this.#offTrack = this.#bumps = this.#drifts = this.#padHits = 0;
    this.#position = this.#karts.length;
    this.#passAt = -9;
    this.#superLap = -1;
    this.#clock = 0;
    this.#call = null;
    this.#shake = 0;
    this.#staged = false;
    this.#phase = "intro";
    this.#phaseTime = 0;
    this.#camYaw = this.#you.heading;
    this.#camFov = 55;
    this.#moveCamera(0);
    this.#previousCamera = structuredClone(this.#camera);
  }

  #go(phase: Phase): void {
    this.#phase = phase;
    this.#phaseTime = 0;
  }

  #say(text: string, tone: "neutral" | "good" | "warn" | "bad" | "accent", seconds: number, sub?: string): void {
    this.#call = { text, sub, tone, id: `call-${text}`, until: this.#time + seconds };
  }

  #emit(type: string, detail: string, strength?: number, moment?: string): void {
    this.#events.push({ time: this.#time, type, detail, ...(strength !== undefined && { strength }), ...(moment && { moment }) });
  }

  // One step ----------------------------------------------------------------

  update(dt: number, input: StepInput): void {
    this.#time += dt;
    this.#phaseTime += dt;
    const mine = this.#controlsFrom(input);
    for (const k of this.#karts) {
      k.px = k.x;
      k.pz = k.z;
      k.pheading = k.heading;
    }
    this.#previousCamera.position = [...this.#camera.position];
    this.#previousCamera.target = [...this.#camera.target];
    this.#previousCamera.fov = this.#camera.fov;

    if (this.#phase === "intro") {
      if (this.#phaseTime > 2.8 || (this.#phaseTime > 0.4 && input.pressed("drift"))) {
        this.#go("countdown");
        this.#say("3", "neutral", 1);
        this.#emit("bounce", "3", 0.7);
      }
    } else if (this.#phase === "countdown") {
      this.#countdown(dt, mine, input);
    } else {
      if (this.#phase === "finished" && this.#phaseTime > 1.5 && input.pressed("drift")) {
        this.#reset();
        return;
      }
      this.#clock += dt;
      this.#drive(dt, mine);
    }

    this.#tumble(dt);
    this.#moveCamera(dt);
  }

  #controlsFrom(input: StepInput): Controls {
    const z = input.axis("z");
    // Touch screens hold the gas for you, so the thumb only steers and brakes.
    const gas = this.#touch ? (z > 0.45 ? -1 : 1) : -z;
    return { steer: input.axis("steer"), gas, drift: input.down("drift") };
  }

  #countdown(dt: number, mine: Controls, input: StepInput): void {
    const left = COUNTDOWN - this.#phaseTime;
    const step = Math.ceil(left);
    if (step >= 1 && step < Math.ceil(left + dt)) {
      this.#say(String(step), step === 1 ? "warn" : "neutral", 1);
      this.#emit("bounce", String(step), 0.7);
    }
    for (const k of this.#karts) {
      const gas = k.you ? (this.#touch ? input.pressed("drift") : mine.gas > 0.5) : left <= k.mind.style.launch;
      if (gas && k.launched === null) k.launched = left;
      if (k.you && !this.#touch && mine.gas <= 0.5 && left > 0.5) k.launched = null;
    }
    if (left > 0) return;
    this.#go("racing");
    this.#say("GO!", "good", 1.1);
    this.#emit("point", "Go");
    for (const k of this.#karts) {
      if (k.launched !== null && k.launched <= 0.5 && k.launched >= 0) {
        this.#boost(k, CONFIG.startBoostTime, 0.5);
        if (k.you) {
          this.#say("GO!", "good", 1.4, "Perfect start!");
          this.#emit("swish", "Perfect start", 1);
        }
      }
    }
  }

  #drive(dt: number, mine: Controls): void {
    for (const k of this.#karts) {
      let controls: Controls;
      if (k.you && k.finished === null) controls = mine;
      else {
        controls = this.#think(k, k.mind, dt);
        if (k.finished !== null) controls = { ...controls, gas: speedOf(k) > 9 ? 0 : controls.gas, drift: false };
      }
      this.#steer(k, controls, dt);
    }
    this.#collide();
    this.#obstacles();
    for (const k of this.#karts) this.#track(k, dt);
    this.#rank();
    if (this.#phase === "racing" && this.#you.finished !== null) this.#finish();
    for (const p of this.#puffs) p.age += dt;
  }

  // Vehicle -----------------------------------------------------------------

  #pace(k: Kart): number {
    if (k.you) return 1;
    const gap = clamp((this.#you.progress - k.progress) / 25, -1, 1);
    const band = this.#you.finished === null ? 1 + CONFIG.rubberBand * gap : 1;
    return PACE[this.#difficulty]() * band;
  }

  #boost(k: Kart, seconds: number, kick: number): void {
    k.boost = Math.max(k.boost, seconds);
    const fwd = forwardSpeed(k);
    const target = k.tune.topSpeed * this.#pace(k) * (1 + (CONFIG.boostPower - 1) * kick);
    if (fwd < target) {
      k.vx += Math.sin(k.heading) * (target - fwd);
      k.vz += Math.cos(k.heading) * (target - fwd);
    }
  }

  #steer(k: Kart, controls: Controls, dt: number): void {
    const { tune } = k;
    k.steer = damp(k.steer, clamp(controls.steer, -1, 1), 0.045, dt);
    k.hop += dt;
    const fx = Math.sin(k.heading);
    const fz = Math.cos(k.heading);
    // Right of the nose.
    const rx = -fz;
    const rz = fx;
    let ahead = k.vx * fx + k.vz * fz;
    let side = k.vx * rx + k.vz * rz;
    const road = this.#circuit.sample(k.s);
    const offRoad = Math.abs(k.lat) > road.half + 0.5;

    const boosting = k.boost > 0;
    k.boost = Math.max(0, k.boost - dt);
    let limit = tune.topSpeed * this.#pace(k);
    if (boosting) limit *= CONFIG.boostPower;
    if (offRoad) limit *= boosting ? lerp(CONFIG.grassSpeed, 1, 0.5) : CONFIG.grassSpeed;
    if (k.drafting) limit *= CONFIG.slipstream;

    if (controls.gas > 0.1) {
      if (ahead < limit) ahead = Math.min(limit, ahead + tune.acceleration * controls.gas * (boosting ? 2.4 : 1) * (1 - 0.45 * clamp(ahead / limit, 0, 1)) * dt);
    } else if (controls.gas < -0.1) {
      if (ahead > 0.3) ahead = Math.max(0, ahead - CONFIG.brakePower * -controls.gas * dt);
      else ahead = Math.max(-CONFIG.reverseSpeed, ahead - tune.acceleration * 0.6 * dt);
    } else ahead *= Math.exp(-0.7 * dt);
    if (ahead > limit) ahead = limit + (ahead - limit) * Math.exp(-(offRoad ? 3.2 : 1.6) * dt);

    // Drifting: hold it while turning and let go for the boost you charged.
    if (!k.drift && controls.drift && Math.abs(controls.steer) > 0.25 && ahead > 7 && !offRoad) {
      k.drift = controls.steer > 0 ? 1 : -1;
      k.charge = 0;
      k.hop = 0;
      if (k.you) this.#emit("swish", "Drift", 0.4);
    }
    if (k.drift) {
      const into = Math.max(0, k.steer * k.drift);
      k.charge = Math.min(CONFIG.superCharge, k.charge + dt * (0.75 + into * 0.6));
      if (!controls.drift || ahead < 5 || (offRoad && Math.abs(k.lat) > road.half + 2)) this.#release(k, !controls.drift);
    }

    const roll = clamp(Math.abs(ahead) / 4.5, 0, 1) * Math.sign(ahead);
    const turn = k.drift
      ? k.drift * tune.handling * CONFIG.driftTurn * (0.62 + 0.55 * k.steer * k.drift)
      : k.steer * tune.handling * roll * (1 - 0.18 * clamp(ahead / (tune.topSpeed * CONFIG.boostPower), 0, 1));
    const grip = k.drift ? CONFIG.driftGrip : offRoad ? tune.grip * 0.6 : tune.grip;
    const kept = side * Math.exp(-grip * dt);
    // Some of what the tyres scrub off goes back into the drive, so corners flow.
    ahead += (Math.abs(side) - Math.abs(kept)) * 0.35 * Math.sign(ahead);
    side = kept;
    k.vx = fx * ahead + rx * side;
    k.vz = fz * ahead + rz * side;
    k.heading = wrapAngle(k.heading - turn * dt);
    k.x += k.vx * dt;
    k.z += k.vz * dt;

    k.puff -= dt;
    if (k.puff <= 0 && (k.drift || offRoad) && Math.abs(ahead) > 5) {
      k.puff = 0.05;
      const p = this.#puffs[this.#nextPuff++ % this.#puffs.length]!;
      const across = (this.#nextPuff % 2 ? 1 : -1) * KART_RIG.wheelX;
      p.x = k.x - Math.sin(k.heading) * 0.75 - Math.cos(k.heading) * across;
      p.z = k.z - Math.cos(k.heading) * 0.75 + Math.sin(k.heading) * across;
      p.y = 0.15;
      p.age = 0;
    }
  }

  #release(k: Kart, reward: boolean): void {
    const charge = k.charge;
    k.drift = 0;
    k.charge = 0;
    if (!reward || charge < CONFIG.driftCharge) return;
    const big = charge >= CONFIG.superCharge - 0.01;
    this.#boost(k, big ? CONFIG.superBoostTime : CONFIG.driftBoostTime, big ? 0.75 : 0.45);
    if (!k.you) return;
    this.#drifts++;
    const moment = big && this.#superLap !== k.lapsDone ? `Super drift boost on lap ${k.lapsDone + 1}` : undefined;
    if (moment) this.#superLap = k.lapsDone;
    this.#emit("hit", big ? "Super drift boost" : "Drift boost", big ? 0.9 : 0.55, moment);
    if (big) this.#shake = Math.max(this.#shake, 0.07);
  }

  // Contact -----------------------------------------------------------------

  #collide(): void {
    const karts = this.#karts;
    for (const k of karts) k.drafting = false;
    for (let i = 0; i < karts.length; i++) {
      for (let j = i + 1; j < karts.length; j++) {
        const a = karts[i]!;
        const b = karts[j]!;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        this.#draft(a, b, dx, dz, d);
        this.#draft(b, a, -dx, -dz, d);
        const reach = a.tune.radius + b.tune.radius;
        if (d >= reach || d < 1e-4) continue;
        const nx = dx / d;
        const nz = dz / d;
        const ma = a.tune.mass;
        const mb = b.tune.mass;
        const overlap = reach - d;
        a.x -= nx * overlap * (mb / (ma + mb));
        a.z -= nz * overlap * (mb / (ma + mb));
        b.x += nx * overlap * (ma / (ma + mb));
        b.z += nz * overlap * (ma / (ma + mb));
        const closing = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
        if (closing >= 0) continue;
        const push = (-(1 + CONFIG.bumpBounce) * closing) / (1 / ma + 1 / mb);
        a.vx -= (nx * push) / ma;
        a.vz -= (nz * push) / ma;
        b.vx += (nx * push) / mb;
        b.vz += (nz * push) / mb;
        const key = `${a.id}|${b.id}`;
        if (-closing > 1.4 && this.#time - (this.#bumpAt.get(key) ?? -9) > 0.6) {
          this.#bumpAt.set(key, this.#time);
          if (a.you || b.you) {
            this.#bumps++;
            this.#shake = Math.max(this.#shake, clamp(-closing * 0.025, 0.05, 0.16));
            this.#emit("hit", `Bump with ${(a.you ? b : a).name}`, clamp(-closing / 8, 0.3, 1));
          }
        }
      }
    }
  }

  /** Tucked in behind another kart, the air helps you past. */
  #draft(k: Kart, other: Kart, dx: number, dz: number, d: number): void {
    if (d < 2 || d > 8 || speedOf(k) < 9) return;
    const along = (dx * Math.sin(k.heading) + dz * Math.cos(k.heading)) / d;
    if (along > 0.97 && speedOf(other) > 7) k.drafting = true;
  }

  #obstacles(): void {
    for (const k of this.#karts) {
      const r = k.tune.radius * 0.85;
      for (const solid of this.#layout.solids) {
        const dx = k.x - solid.x;
        const dz = k.z - solid.z;
        if (Math.abs(dx) > solid.halfX + solid.halfZ + r || Math.abs(dz) > solid.halfX + solid.halfZ + r) continue;
        const c = Math.cos(solid.yaw);
        const s = Math.sin(solid.yaw);
        const lx = dx * c - dz * s;
        const lz = dx * s + dz * c;
        let nx = lx - clamp(lx, -solid.halfX, solid.halfX);
        let nz = lz - clamp(lz, -solid.halfZ, solid.halfZ);
        let depth: number;
        const gap = Math.hypot(nx, nz);
        if (gap > 1e-5) {
          if (gap >= r) continue;
          depth = r - gap;
          nx /= gap;
          nz /= gap;
        } else if (solid.halfX - Math.abs(lx) < solid.halfZ - Math.abs(lz)) {
          depth = solid.halfX - Math.abs(lx) + r;
          nx = Math.sign(lx) || 1;
          nz = 0;
        } else {
          depth = solid.halfZ - Math.abs(lz) + r;
          nx = 0;
          nz = Math.sign(lz) || 1;
        }
        const wx = nx * c + nz * s;
        const wz = -nx * s + nz * c;
        k.x += wx * depth;
        k.z += wz * depth;
        const into = k.vx * wx + k.vz * wz;
        if (into >= 0) continue;
        k.vx -= wx * into * 1.35;
        k.vz -= wz * into * 1.35;
        k.vx *= 0.94;
        k.vz *= 0.94;
        if (-into > 3) {
          if (k.drift) this.#release(k, false);
          if (k.you && this.#time - (this.#bumpAt.get(solid.id) ?? -9) > 0.6) {
            this.#bumpAt.set(solid.id, this.#time);
            this.#bumps++;
            this.#shake = Math.max(this.#shake, clamp(-into * 0.018, 0.05, 0.18));
            this.#emit("net", "Into the barrier", clamp(-into / 10, 0.3, 1));
          }
        }
      }
      for (const t of this.#tumbles) {
        const dx = t.x - k.x;
        const dz = t.z - k.z;
        const d = Math.hypot(dx, dz);
        if (d > r + t.loose.radius || d < 1e-4 || t.y > t.loose.y + 0.6 || speedOf(k) < 1) continue;
        t.vx = k.vx * 1.05 + (dx / d) * 3;
        t.vz = k.vz * 1.05 + (dz / d) * 3;
        t.vy = 3 + speedOf(k) * 0.18;
        t.spin = 260 + speedOf(k) * 20;
        t.live = true;
        t.x = k.x + (dx / d) * (r + t.loose.radius + 0.05);
        t.z = k.z + (dz / d) * (r + t.loose.radius + 0.05);
        k.vx *= 0.95;
        k.vz *= 0.95;
        if (k.you) this.#emit("bounce", "Cone!", 0.7);
      }
      let inside: string | null = null;
      for (const pad of this.#layout.pads) {
        const dx = k.x - pad.x;
        const dz = k.z - pad.z;
        const c = Math.cos(pad.yaw);
        const s = Math.sin(pad.yaw);
        if (Math.abs(dx * c - dz * s) > pad.halfX + 0.35 || Math.abs(dx * s + dz * c) > pad.halfZ + 0.35) continue;
        inside = pad.id;
        if (k.onPad === pad.id) continue;
        this.#boost(k, CONFIG.padBoostTime * pad.boost, 0.6);
        if (k.you) {
          this.#padHits++;
          this.#emit("swish", "Boost pad", 1);
          this.#shake = Math.max(this.#shake, 0.05);
        }
      }
      k.onPad = inside;
    }
  }

  #tumble(dt: number): void {
    for (const t of this.#tumbles) {
      if (!t.live) continue;
      t.vy -= 18 * dt;
      t.x += t.vx * dt;
      t.y += t.vy * dt;
      t.z += t.vz * dt;
      t.tilt += t.spin * dt;
      const floor = t.loose.y * 0.6;
      if (t.y <= floor && t.vy < 0) {
        t.y = floor;
        t.vy *= -0.35;
        t.vx *= 0.6;
        t.vz *= 0.6;
        t.spin *= 0.5;
        if (Math.abs(t.vy) < 0.6) {
          t.live = false;
          t.tilt = 90;
        }
      }
    }
  }

  // Where everyone is ------------------------------------------------------

  #track(k: Kart, dt: number): void {
    const circuit = this.#circuit;
    let at = circuit.locate(k.x, k.z, k.index);
    const half = circuit.sample(at.s).half;
    const fence = half + 9;
    // An unseen fence well off the road keeps karts in the arena and shortcuts closed.
    if (Math.abs(at.lat) > fence) {
      const over = at.lat - Math.sign(at.lat) * fence;
      const p = circuit.sample(at.s);
      k.x += p.tz * over;
      k.z -= p.tx * over;
      const out = (-p.tz * k.vx + p.tx * k.vz) * Math.sign(at.lat);
      if (out > 0) {
        k.vx -= -p.tz * Math.sign(at.lat) * out;
        k.vz -= p.tx * Math.sign(at.lat) * out;
      }
      at = circuit.locate(k.x, k.z, at.index);
    }
    let moved = at.s - k.s;
    if (moved > circuit.length / 2) moved -= circuit.length;
    if (moved < -circuit.length / 2) moved += circuit.length;
    k.index = at.index;
    k.s = at.s;
    k.lat = at.lat;
    k.progress += moved;

    const speed = speedOf(k);
    const road = circuit.sample(at.s);
    const heading = Math.sin(k.heading) * road.tx + Math.cos(k.heading) * road.tz;
    k.wrong = heading < -0.35 && forwardSpeed(k) > 2 ? k.wrong + dt : 0;
    if (k.finished !== null) return;

    if (k.you && Math.abs(k.lat) > road.half + 0.5) this.#offTrack += dt;
    // A kart wedged against something is put back on the road.
    k.stuck = speed < 1.6 && (!k.you || this.#clock > 4) ? k.stuck + dt : 0;
    if (k.stuck > 2.2 || (!k.you && k.wrong > 2)) this.#rescue(k);

    const lapsDone = Math.floor(k.progress / circuit.length);
    if (lapsDone > k.lapsDone) {
      k.lapsDone = lapsDone;
      k.lapTimes.push(this.#clock - k.lapStart);
      k.lapStart = this.#clock;
      if (lapsDone >= CONFIG.laps) {
        k.finished = this.#clock - (k.progress - circuit.length * CONFIG.laps) / Math.max(5, speed);
        k.drift = 0;
        k.charge = 0;
      } else if (k.you) {
        const last = lapsDone === CONFIG.laps - 1;
        const time = raceTime(k.lapTimes[k.lapTimes.length - 1]!);
        this.#say(last ? "Final lap!" : `Lap ${lapsDone + 1}`, last ? "warn" : "neutral", 1.6, time);
        this.#emit("point", last ? "Final lap" : `Lap ${lapsDone + 1}`);
      }
    }
  }

  #rescue(k: Kart): void {
    const spot = this.#circuit.point(k.s, clamp(k.lat, -1.5, 1.5));
    Object.assign(k, { x: spot.x, z: spot.z, px: spot.x, pz: spot.z, heading: spot.yaw, pheading: spot.yaw, vx: 0, vz: 0, stuck: 0, wrong: 0, drift: 0, charge: 0 });
    k.index = this.#circuit.locate(spot.x, spot.z).index;
    if (k.you) {
      this.#say("Back on track", "neutral", 1.2);
      this.#emit("net", "Back on track", 0.5);
    }
  }

  #standings(): Kart[] {
    return [...this.#karts].sort((a, b) => {
      if (a.finished !== null || b.finished !== null) return (a.finished ?? Infinity) - (b.finished ?? Infinity);
      return b.progress - a.progress;
    });
  }

  #rank(): void {
    const you = this.#you;
    this.#position = this.#standings().indexOf(you) + 1;
    if (you.finished !== null) return;
    for (const k of this.#karts) {
      if (k.you) continue;
      const was = this.#ahead.get(k.id)!;
      const gap = k.progress - you.progress;
      const now = was ? gap > -1.2 : gap > 1.2;
      this.#ahead.set(k.id, now);
      if (was && !now && this.#clock > 2.5 && this.#time - this.#passAt > 1.5) {
        this.#passAt = this.#time;
        const place = ordinal(this.#position);
        this.#emit("swish", `Passed ${k.name}`, 0.8, `Overtakes ${k.name} for ${place}`);
        this.#say(this.#position === 1 ? "In the lead!" : `Passed ${k.name}`, "good", 1.1);
      }
    }
  }

  #finish(): void {
    const order = this.#standings();
    const you = this.#you;
    const place = order.indexOf(you) + 1;
    this.#position = place;
    const other = order.find((k) => !k.you && k.finished !== null);
    const close = other && Math.abs(other.finished! - you.finished!) < 0.25;
    const name = this.#layout.name;
    const moment = close ? `Photo finish on ${name}` : place === 1 ? `Takes the flag on ${name}` : `Finishes ${ordinal(place)} on ${name}`;
    this.#emit("point", place === 1 ? "You win" : `Finished ${ordinal(place)}`, 1, moment);
    this.#go("finished");
    this.#call = null;
  }

  result(): RunResult | null {
    const you = this.#you;
    if (you.finished === null) return null;
    const place = this.#position;
    const best = Math.min(...you.lapTimes);
    return {
      won: place === 1,
      score: [1000, 600, 350, 150][place - 1]! + Math.max(0, Math.round((90 - you.finished) * 10)),
      summary: `${ordinal(place)} of ${this.#karts.length} on ${this.#layout.name} in ${raceTime(you.finished)}`,
      stats: {
        position: place,
        lapTime: best,
        raceTime: you.finished,
        offTrack: this.#offTrack,
        bumps: this.#bumps,
        driftBoosts: this.#drifts,
        padBoosts: this.#padHits,
      },
    };
  }

  // The drivers -------------------------------------------------------------

  /** Steer toward a point up the road, brake for what is coming, drift the tight parts. */
  #think(k: Kart, m: Mind, dt: number): Controls {
    const { style } = m;
    m.wander = damp(m.wander, m.rng.normal() * style.wander, 0.25, dt);
    m.wait -= dt;
    if (m.wait > 0) return m.controls;
    m.wait = style.reaction;

    const circuit = this.#circuit;
    const speed = Math.max(0, forwardSpeed(k));
    const reach = 2.6 + speed * style.look;
    const road = circuit.sample(k.s);
    let bend = 0;
    for (let d = 1; d <= 3 + speed * 0.55; d += circuit.step) {
      const c = circuit.sample(k.s + d).curve;
      if (Math.abs(c) > Math.abs(bend)) bend = c;
    }
    const turnIn = circuit.sample(k.s + reach * 0.8).curve;
    const room = road.half - 1;
    let line = clamp(turnIn * 14, -1, 1) * style.line * room;

    for (const pad of this.#layout.pads) {
      const p = circuit.locate(pad.x, pad.z);
      const gap = circuit.wrap(p.s - k.s);
      if (gap > 2 && gap < 20 && style.pads > 0) line = lerp(line, p.lat, style.pads);
    }
    for (const other of this.#karts) {
      if (other === k) continue;
      const gap = other.progress - k.progress;
      const lap = gap - Math.round(gap / circuit.length) * circuit.length;
      if (lap > 0.5 && lap < 7 && Math.abs(other.lat - line) < 1.7 && speedOf(other) < speed + 1.5) line = other.lat + (other.lat > 0 ? -2.1 : 2.1);
      if (Math.abs(lap) < 1.8 && Math.abs(other.lat - k.lat) < 3.2) line = lerp(line, other.lat, style.lean * (other.you ? 1 : 0.4));
      if (style.block && other.you && lap < -1.5 && lap > -9) line = lerp(line, other.lat, style.block);
    }
    const dodge = (x: number, z: number, wide: number) => {
      const p = circuit.locate(x, z);
      const gap = circuit.wrap(p.s - k.s);
      if (gap > 16 || Math.abs(p.lat) > road.half + 0.5 || Math.abs(line - p.lat) > wide + 1.3) return;
      const side = p.lat > 0 ? -1 : 1;
      line = p.lat + side * (wide + 1.4);
    };
    if (style.wander < 0.5) {
      for (const solid of this.#layout.solids) dodge(solid.x, solid.z, Math.max(solid.halfX, solid.halfZ));
      for (const t of this.#tumbles) if (!t.live && t.tilt === 0) dodge(t.x, t.z, t.loose.radius);
    }

    const aim = circuit.point(k.s + reach, clamp(line, -room, room));
    const error = wrapAngle(Math.atan2(aim.x - k.x, aim.z - k.z) - k.heading);
    // Positive turns right, which is a falling heading.
    const need = -error * 4.2 + m.wander;

    let steer: number;
    let drift = false;
    if (k.drift) {
      steer = clamp((need / (k.tune.handling * CONFIG.driftTurn) / k.drift - 0.62) / 0.55, -1, 1) * k.drift;
      const still = circuit.sample(k.s + 2 + speed * 0.25).curve * k.drift;
      const charged = k.charge >= CONFIG.superCharge - 0.01 || (k.charge >= CONFIG.driftCharge && still < style.drift * 0.6);
      const losing = need * k.drift < -0.7 || Math.abs(k.lat) > road.half - 0.3;
      drift = !charged && !losing && (still > style.drift * 0.25 || k.charge < CONFIG.driftCharge);
    } else {
      steer = clamp(need / k.tune.handling, -1, 1);
      if (style.drift > 0 && speed > 10 && Math.abs(k.lat) < road.half - 0.8) {
        let sweep = 0;
        for (let d = 1; d < 13; d += circuit.step) sweep += circuit.sample(k.s + d).curve * circuit.step;
        if (Math.abs(sweep) > style.drift * 17 && sweep * steer > 0.12 && Math.abs(steer) > 0.28) drift = true;
      }
    }

    let gas = style.throttle;
    const hold = k.drift ? CONFIG.driftTurn * 1.15 : 1;
    const corner = (k.tune.handling * hold * style.corner) / Math.max(Math.abs(bend), 0.001) + 1;
    if (speed > corner + 3) gas = -1;
    else if (speed > corner) gas = 0;
    // Facing the wrong way with no room: back off and turn round.
    if (Math.abs(error) > 2 && speed < 3) {
      gas = -1;
      steer = error > 0 ? 1 : -1;
    }
    m.controls = { steer, gas, drift };
    return m.controls;
  }

  /** Drive your kart through the same controls a person uses. */
  autopilot(input: VirtualInput, dt: number): void {
    const you = this.#you;
    let controls = idle();
    if (this.#phase === "countdown") controls.gas = COUNTDOWN - this.#phaseTime <= this.#agent.style.launch ? 1 : 0;
    else if (this.#phase === "racing") controls = this.#think(you, this.#agent, dt);
    else if (this.#phase === "finished" && this.#phaseTime > 9) input.tap("drift");
    input.setAxis("steer", controls.steer);
    input.setAxis("z", -controls.gas);
    if (controls.drift) input.press("drift");
    else input.release("drift");
  }

  // Presentation ------------------------------------------------------------

  #moveCamera(dt: number): void {
    const you = this.#you;
    const speed = speedOf(you);
    const travel = speed > 4 ? wrapAngle(Math.atan2(you.vx, you.vz) - you.heading) : 0;
    const wanted = you.heading + clamp(travel, -0.7, 0.7) * 0.55;
    this.#camYaw = wrapAngle(this.#camYaw + wrapAngle(wanted - this.#camYaw) * (1 - Math.pow(0.5, dt / 0.11)));
    this.#shake = damp(this.#shake, 0, 0.09, dt);

    let yaw = this.#camYaw;
    let back = 5 + speed * 0.012;
    let height = 2.7;
    let look = 3.6;
    let lookHeight = 0.75;
    let fov = 55 + clamp(speed / CONFIG.topSpeed, 0, 1) * 9 + (you.boost > 0 ? 13 : 0);
    if (this.#phase === "intro") {
      const t = smooth(this.#phaseTime / 2.8);
      // Swing in over the infield: the other side is the grandstand roof.
      yaw -= (1 - t) * 2.5;
      back += (1 - t) * 13;
      height += (1 - t) * 8;
      look = lerp(8, look, t);
      fov = lerp(48, 55, t);
    } else if (this.#phase === "finished") {
      const t = smooth(this.#phaseTime / 1.6);
      yaw += t * (2.55 + Math.sin(this.#phaseTime * 0.35) * 0.5);
      back = lerp(back, 5.6, t);
      height = lerp(height, 1.9, t);
      look = lerp(look, 0, t);
      lookHeight = lerp(lookHeight, 1.25, t);
      fov = lerp(fov, 48, t);
    }
    this.#camFov = dt === 0 ? fov : damp(this.#camFov, fov, 0.09, dt);
    const s = this.#shake;
    const t = this.#time;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    this.#camera = {
      position: [you.x - fx * back + Math.sin(t * 83) * s, height + Math.sin(t * 67) * s, you.z - fz * back + Math.cos(t * 71) * s],
      target: [you.x + fx * look, lookHeight, you.z + fz * look],
      fov: this.#camFov,
    };
  }

  render(alpha: number, pose: Pose): CameraPose {
    if (!this.#staged) this.#stage(pose);
    const t = this.#time;
    for (const k of this.#karts) this.#poseKart(pose, k, alpha);
    this.#posePieces(pose, alpha);
    const a = this.#previousCamera;
    const b = this.#camera;
    const mixed = (p: Vec3, q: Vec3): Vec3 => [lerp(p[0], q[0], alpha), lerp(p[1], q[1], alpha), lerp(p[2], q[2], alpha)];
    const camera = { position: mixed(a.position, b.position), target: mixed(a.target, b.target), fov: lerp(a.fov, b.fov, alpha) };
    this.#poseStreaks(pose, camera, t);
    return camera;
  }

  /** The road follows this level's checkpoints; other levels are tucked away. */
  #stage(pose: Pose): void {
    this.#staged = true;
    const listed = (id: string) => pose.get(id) !== undefined;
    for (let number = 0; number < TRACKS.length; number++) {
      const layout = number === this.#trackNumber ? this.#layout : readLevel(this.#entities, number);
      const group = layout.group;
      if (!group) continue;
      const active = number === this.#trackNumber;
      if (listed(group.id)) pose.set(group.id, group.position, group.rotation, active ? group.scale : 0);
      const pieces = active ? roadPieces(this.#circuit) : null;
      for (const kind of PIECE_KINDS) {
        const layer = ROAD_LAYERS[kind];
        for (let i = 0; i < layout.pieces[kind]; i++) {
          const id = pieceId(group.id, kind, i);
          if (!listed(id)) continue;
          const p = pieces?.[kind][i];
          if (p) pose.set(id, this.#inside(group, p.x, layer.y, p.z), [0, p.yaw - group.rotation[1], 0], [p.width, layer.height, p.length]);
          else pose.set(id, [0, -5, 0], [0, 0, 0], 0);
        }
      }
      if (!active) for (const loose of layout.loose) if (listed(loose.id)) pose.set(loose.id, this.#inside(group, loose.x, loose.y, loose.z), [0, loose.yaw, 0]);
    }
  }

  /** A world place as a child of `group` sees it. */
  #inside(group: Entity, x: number, y: number, z: number): Vec3 {
    const a = group.rotation[1] / TO_DEG;
    const dx = x - group.position[0];
    const dz = z - group.position[2];
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [(dx * c - dz * s) / group.scale[0], (y - group.position[1]) / group.scale[1], (dx * s + dz * c) / group.scale[2]];
  }

  #poseKart(pose: Pose, k: Kart, alpha: number): void {
    const x = lerp(k.px, k.x, alpha);
    const z = lerp(k.pz, k.z, alpha);
    const heading = k.pheading + wrapAngle(k.heading - k.pheading) * alpha;
    const hop = k.hop < 0.24 ? Math.sin((k.hop / 0.24) * Math.PI) * 0.14 : 0;
    // A drifting kart hangs its tail out past the way it is going.
    const swing = k.drift * 0.2;
    const lean = k.steer * clamp(speedOf(k) / 14, 0, 1) * (k.drift ? 7 : 4);
    const bob = this.#phase === "countdown" || this.#phase === "intro" ? Math.sin(this.#time * 38 + k.progress) * 0.008 : 0;
    pose.set(k.id, [x, KART_RIG.ride + hop + bob, z], [0, (heading - swing) * TO_DEG, lean]);
    const turn = -k.steer * 24 + swing * TO_DEG * 0.5;
    const { wheelX, wheelY, frontZ, flameX, flameY, flameZ, flameLength } = KART_RIG;
    pose.set(`${k.id}_wheel_fl`, [wheelX, wheelY, frontZ], [0, turn, 90]);
    pose.set(`${k.id}_wheel_fr`, [-wheelX, wheelY, frontZ], [0, turn, 90]);
    const flare = k.boost > 0 ? 0.8 + Math.sin(this.#time * 57 + k.progress) * 0.25 : 0;
    for (const [id, side] of [
      ["flame_l", 1],
      ["flame_r", -1],
    ] as const) {
      pose.set(`${k.id}_${id}`, [side * flameX, flameY, flameZ - (flameLength * flare) / 2], [-90, 0, 0], [flare, flare * 1.25, flare]);
    }
  }

  #posePieces(pose: Pose, alpha: number): void {
    const group = this.#layout.group;
    if (group) {
      for (const t of this.#tumbles) {
        pose.set(t.loose.id, this.#inside(group, t.x, t.y, t.z), [t.tilt, t.yaw, 0]);
      }
    }
    for (let i = 0; i < POOLS.dust; i++) {
      const p = this.#puffs[i]!;
      const life = p.age / 0.55;
      const size = life < 1 ? (0.8 + life * 0.6) * (1 - life) : 0;
      pose.set(`dust_${i}`, [p.x, p.y + Math.sin(life * Math.PI) * 0.3, p.z], [life * 260 + i * 31, i * 47, life * 190], size);
    }

    const you = this.#you;
    const x = lerp(you.px, you.x, alpha);
    const z = lerp(you.pz, you.z, alpha);
    const fx = Math.sin(you.heading);
    const fz = Math.cos(you.heading);
    for (const [name, shown] of [
      ["spark_blue", you.drift !== 0 && you.charge >= CONFIG.driftCharge && you.charge < CONFIG.superCharge - 0.01],
      ["spark_orange", you.drift !== 0 && you.charge >= CONFIG.superCharge - 0.01],
    ] as const) {
      for (let i = 0; i < POOLS[name]; i++) {
        const side = i % 2 ? 1 : -1;
        const age = (this.#time * 5 + i * 0.37) % 1;
        const across = side * (KART_RIG.wheelX + age * 0.35);
        const behind = 0.65 + age * 0.9;
        pose.set(
          `${name}_${i}`,
          [x - fx * behind - fz * across, 0.12 + Math.sin(age * Math.PI) * 0.35, z - fz * behind + fx * across],
          [age * 400, i * 60, 45],
          shown ? 1.15 - age : 0,
        );
      }
    }

    const gantry = this.#circuit.point(0);
    const lit = this.#phase === "countdown" ? Math.min(3, Math.floor(this.#phaseTime) + 1) : 0;
    const green = this.#phase === "racing" && this.#phaseTime < 2.5;
    for (let i = 0; i < 3; i++) {
      const across = (i - 1) * 0.9;
      const at: Vec3 = [
        gantry.x - Math.cos(gantry.yaw) * across - Math.sin(gantry.yaw) * 0.32,
        GANTRY_HEIGHT - 0.55,
        gantry.z + Math.sin(gantry.yaw) * across - Math.cos(gantry.yaw) * 0.32,
      ];
      pose.set(`lamp_red_${i}`, at, [90, gantry.yaw * TO_DEG, 0], i < lit ? 1 : 0);
      pose.set(`lamp_green_${i}`, at, [90, gantry.yaw * TO_DEG, 0], green ? 1 : 0);
    }

    const party = this.#phase === "finished" && this.#position === 1;
    for (let i = 0; i < POOLS.confetti; i++) {
      const fall = (this.#phaseTime * (0.9 + (i % 5) * 0.14) + i * 0.173) % 4.5;
      const angle = i * 2.4 + this.#phaseTime * 0.4;
      const radius = 0.6 + ((i * 7) % 11) * 0.22;
      pose.set(
        `confetti_${i}`,
        [x + Math.cos(angle) * radius, 4.6 - fall, z + Math.sin(angle) * radius],
        [this.#phaseTime * 260 + i * 31, this.#phaseTime * 120, i * 53],
        party ? 1 : 0,
      );
    }
  }

  /** Lines of air rushing past while boosting. */
  #poseStreaks(pose: Pose, camera: CameraPose, t: number): void {
    const shown = this.#you.boost > 0 && this.#phase === "racing";
    const dx = camera.target[0] - camera.position[0];
    const dz = camera.target[2] - camera.position[2];
    const yaw = Math.atan2(dx, dz);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    for (let i = 0; i < POOLS.streak; i++) {
      const run = (t * 2.6 + i * 0.381) % 1;
      const depth = 13 - run * 10;
      const angle = i * 2.399;
      const across = Math.cos(angle) * (2.4 + (i % 3) * 0.5);
      const up = Math.sin(angle) * 1.5;
      pose.set(
        `streak_${i}`,
        [camera.position[0] + fx * depth - fz * across, Math.max(0.2, camera.position[1] - 0.9 + up), camera.position[2] + fz * depth + fx * across],
        [0, yaw * TO_DEG, 0],
        shown ? [1, 1, 0.6 + run * 0.8] : 0,
      );
    }
  }

  hud() {
    const you = this.#you;
    const order = this.#standings();
    const speed = speedOf(you);
    const call = this.#call && this.#time < this.#call.until ? this.#call : you.wrong > 0.8 ? { text: "Wrong way", tone: "bad" as const, id: "wrong" } : null;
    return buildKartHud({
      phase: this.#phase,
      track: this.#layout.name,
      rivals: this.#karts.filter((k) => !k.you).map((k) => k.name).join(", "),
      rivalLevel: this.#difficulty[0]!.toUpperCase() + this.#difficulty.slice(1),
      laps: CONFIG.laps,
      lap: clamp(you.lapsDone + 1, 1, CONFIG.laps),
      position: this.#position,
      standings: order.map((k) => ({ name: k.name, color: k.color, you: k.you, lap: clamp(k.lapsDone + 1, 1, CONFIG.laps), finished: k.finished })),
      clock: you.finished ?? this.#clock,
      lapClock: you.finished === null ? this.#clock - you.lapStart : (you.lapTimes[you.lapTimes.length - 1] ?? 0),
      bestLap: you.lapTimes.length ? Math.min(...you.lapTimes) : null,
      speed: Math.round(speed * 3.6),
      pace: Math.round(clamp(speed / (you.tune.topSpeed * CONFIG.boostPower), 0, 1) * 100) / 100,
      boosting: you.boost > 0,
      charge: you.drift ? clamp(you.charge / CONFIG.superCharge, 0, 1) : null,
      ready: CONFIG.driftCharge / CONFIG.superCharge,
      call,
      showKeys: this.#phase !== "racing" || this.#clock < 7,
      touch: this.#touch,
    });
  }

  drainEvents(): GameEvent[] {
    const out = this.#events;
    this.#events = [];
    return out;
  }

  inspect(): Inspect {
    const you = this.#you;
    const fixed = (v: number) => Number(v.toFixed(1));
    return {
      kart: {
        "speed km/h": Math.round(speedOf(you) * 3.6),
        "drift charge": fixed(you.charge),
        "boost s": fixed(you.boost),
        "off centre m": fixed(you.lat),
        slipstream: you.drafting ? "yes" : "no",
      },
      race: {
        track: this.#layout.name,
        state: this.#phase,
        position: `${this.#position} of ${this.#karts.length}`,
        "distance m": Math.round(you.progress),
        "lap length m": Math.round(this.#circuit.length),
      },
      session: {
        rivals: this.#difficulty,
        bumps: this.#bumps,
        "off track s": fixed(this.#offTrack),
        "drift boosts": this.#drifts,
        "boost pads": this.#padHits,
      },
    };
  }
}

/** Every node the race moves that the scene has. */
function kartNodes(entities: readonly Entity[]): string[] {
  const karts = [PLAYER, ...RIVALS].flatMap((k) => [k.id, ...KART_PARTS.map((p) => `${k.id}_${p}`)]);
  const pools = (Object.keys(POOLS) as (keyof typeof POOLS)[]).flatMap(poolIds);
  const track = TRACKS.flatMap((_, number) => {
    const layout = readLevel(entities, number);
    const group = layout.group;
    if (!group) return [];
    const pieces = PIECE_KINDS.flatMap((kind) => Array.from({ length: layout.pieces[kind] }, (_unused, i) => pieceId(group.id, kind, i)));
    const ids = new Set(entities.map((e) => e.id));
    return [group.id, ...pieces.filter((id) => ids.has(id)), ...layout.loose.map((l) => l.id)];
  });
  return [...karts, ...pools, ...track];
}

export default defineGame({
  title: "Kart Arena",
  actions: {
    buttons: {
      drift: { keys: ["Space", "ShiftLeft", "ShiftRight", "KeyJ", "Enter"], pad: [5, 2], label: "Drift" },
    },
    axes: {
      steer: { negative: ["KeyA", "ArrowLeft"], positive: ["KeyD", "ArrowRight"], padAxis: 0, padNegative: [14], padPositive: [15], touch: "stick-x", assist: true },
      // Up is negative, as on a stick: gas is forward, brake is back.
      z: { negative: ["KeyW", "ArrowUp"], positive: ["KeyS", "ArrowDown"], padNegative: [0, 7, 12], padPositive: [1, 6, 13], touch: "stick-y", assist: true },
    },
  },
  nodes: kartNodes,
  options: {
    track: { label: "Track", values: TRACKS, default: "meadow" },
    difficulty: { label: "Rivals", values: ["rookie", "racer", "champion"], default: "racer" },
  },
  playtest: {
    runs: 3,
    maxSeconds: 160,
    options: { track: "meadow", difficulty: "racer" },
    goals: [
      { metric: "winRate.expert", min: 0.6, label: "Strong drivers cannot beat the racer rivals", raise: { key: "racerPace", by: -0.02 } },
      { metric: "winRate.beginner", max: 0.34, label: "Beginners win too easily", lower: { key: "racerPace", by: 0.02 } },
      { metric: "position", max: 3, label: "The field runs away from most drivers", lower: { key: "racerPace", by: -0.02 } },
      { metric: "offTrack", max: 6, label: "Too much of the race is spent on the grass", lower: { key: "grassSpeed", by: 0.08 } },
      { metric: "bumps", max: 20, label: "The pack bumps too much", lower: { key: "bumpBounce", by: -0.1 } },
      { metric: "raceTime", max: 75, label: "Races run long", lower: { key: "boostPower", by: 0.04 } },
    ],
  },
  create: (context) => new KartRace(context),
});
