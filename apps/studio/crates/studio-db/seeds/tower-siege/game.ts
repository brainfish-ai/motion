// Tower Siege: aim a catapult, loose a stone and knock every golden crown off
// its castle before the stones run out.
//
// The castles are the scene's level groups and every block is its own object
// with a rigid body, so moving, adding, removing or re-weighing blocks in Edit
// mode changes the siege. The catapult's range and stones come from its
// controller; feel and fairness come from config.ts.

import type { Contact, Physics, Quat } from "@motion-sdk/core/physics";
import {
  clamp,
  damp,
  dampVec,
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
  type StepInput,
  type Vec3,
  type VirtualInput,
} from "@motion-sdk/game";

import { CONFIG } from "./config";
import {
  addStone,
  ARM,
  buildStage,
  cupAt,
  dragStones,
  eulerOfQuat,
  firstStrike,
  Gunner,
  knocked,
  launchVelocity,
  obstacleOf,
  quatFromEuler,
  quatMul,
  rangeOf,
  readField,
  releasePoint,
  rotateBy,
  type Castle,
  type Field,
  type Posed,
  type Range,
  type Stage,
} from "./siege";
import { siegeHud, type SiegeHud } from "./ui";

type Phase = SiegeHud["phase"];

const INTRO = 2.6;
const FOV = 32;

interface Particle {
  id: string;
  position: Vec3;
  velocity: Vec3;
  age: number;
  life: number;
  size: number;
}

interface Frame {
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
}

/** `position` and `rotation` in the space of a parent placed at `parent`. */
function within(parent: Frame, position: Vec3, rotation: Quat): { position: Vec3; rotation: Quat } {
  const inverse: Quat = [-parent.rotation[0], -parent.rotation[1], -parent.rotation[2], parent.rotation[3]];
  const local = rotateBy(inverse, [position[0] - parent.position[0], position[1] - parent.position[1], position[2] - parent.position[2]]);
  return {
    position: [local[0] / (parent.scale[0] || 1), local[1] / (parent.scale[1] || 1), local[2] / (parent.scale[2] || 1)],
    rotation: quatMul(inverse, rotation),
  };
}

const effectIds = (entities: readonly Entity[], prefix: string) =>
  entities
    .filter((e) => e.id.startsWith(prefix))
    .map((e) => e.id)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

class TowerSiege implements GameInstance {
  readonly #physics: Physics;
  readonly #field: Field;
  readonly #touch: boolean;
  readonly #rng: Rng;
  readonly #gunner: Gunner;
  #options: Record<string, string>;
  #level = 0;
  #stage!: Stage;
  #probe = 0;
  #range!: Range;
  #rest: Posed[] = [];
  #now: Posed[] = [];
  #down: boolean[] = [];
  #downBefore = 0;
  #phase: Phase = "intro";
  #since = 0;
  #time = 0;
  /** Changes whenever a new shot has to be planned. */
  #turn = 0;
  #angle = 38;
  #power = 0.5;
  #held = { pitch: 0, power: 0 };
  #used = 0;
  #calm = 0;
  #clearedAt: number | null = null;
  #struck = false;
  #collapsed = false;
  #arm: number = ARM.loaded;
  #trace: Vec3[] = [];
  #traceAt = 0;
  #preview: Vec3[] = [];
  #callout: { text: string; sub?: string; until: number } | null = null;
  #events: GameEvent[] = [];
  #loud: Record<string, number> = {};
  #dust: Particle[] = [];
  #sparks: Particle[] = [];
  #nextDust = 0;
  #shake = 0;
  #camera: CameraPose = { position: [0, 8, 24], target: [0, 2.5, 0], fov: FOV };
  /** The box that holds the catapult's working space and the castle. */
  #box: { min: Vec3; max: Vec3 } = { min: [0, 0, 0], max: [0, 0, 0] };
  readonly #aimIds: string[];
  readonly #trailIds: string[];
  readonly #clouds: Entity[];
  readonly #sceneryIds: string[];
  readonly #cannon: Entity | undefined;

  constructor({ physics, seed, options, touch, skill, entities }: GameContext) {
    this.#physics = physics;
    this.#touch = touch;
    this.#field = readField(entities);
    this.#options = options;
    this.#rng = rng(seed);
    this.#gunner = new Gunner(skill, seed);
    this.#dust = effectIds(entities, "dust_").map((id) => ({ id, position: [0, 0, 0], velocity: [0, 0, 0], age: 1, life: 1, size: 0 }));
    this.#sparks = effectIds(entities, "spark_").map((id) => ({ id, position: [0, 0, 0], velocity: [0, 0, 0], age: 1, life: 1, size: 0 }));
    this.#aimIds = effectIds(entities, "aim_dot_");
    this.#trailIds = effectIds(entities, "trail_dot_");
    this.#clouds = entities.filter((e) => e.id.startsWith("cloud_"));
    this.#sceneryIds = entities.filter((e) => e.id === "scenery").map((e) => e.id);
    this.#cannon = entities.find((e) => e.id === this.#field.catapult.id);
    this.#load(this.#chosenLevel(), true);
  }

  setOptions(options: Record<string, string>): void {
    const before = this.#options.level;
    this.#options = options;
    if (options.level !== before) this.#load(this.#chosenLevel(), true);
  }

  dispose(): void {
    this.#stage.world.free();
    this.#gunner.reset();
  }

  #chosenLevel(): number {
    return clamp(Number(this.#options.level ?? 1) - 1, 0, this.#field.castles.length - 1) || 0;
  }

  get #castle(): Castle {
    return this.#field.castles[this.#level]!;
  }

  /** How far this castle sits from the first, which is where the catapult was placed for. */
  get #shift(): Vec3 {
    const a = this.#field.castles[0]!.origin;
    const b = this.#castle.origin;
    return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  }

  #placed(p: Vec3): Vec3 {
    const s = this.#shift;
    return [p[0] + s[0], p[1] + s[1], p[2] + s[2]];
  }

  get #pivot(): Vec3 {
    const c = this.#field.catapult;
    return this.#placed(c.arm?.position ?? [c.position[0], c.position[1] + 1.5, c.position[2]]);
  }

  get #from(): Vec3 {
    return releasePoint(this.#pivot);
  }

  get #crowns(): { left: number; total: number } {
    let left = 0;
    let total = 0;
    this.#castle.blocks.forEach((p, i) => {
      if (!p.crown) return;
      total++;
      if (!this.#down[i]) left++;
    });
    return { left, total };
  }

  #load(level: number, intro: boolean): void {
    this.#stage?.world.free();
    this.#gunner.reset();
    this.#level = level;
    this.#range = rangeOf(this.#field.catapult.params, this.#castle.order);
    this.#stage = buildStage(this.#physics, this.#field, this.#castle);
    this.#probe = this.#stage.world.sphere(this.#stoneRadius, { kind: "dynamic", position: [0, -50, 0], enabled: false });
    // Let the stacks settle out of sight, so "knocked off" is measured from where they stand.
    for (let i = 0; i < 90; i++) this.#stage.world.step(1 / 60);
    this.#stage.world.contacts();
    this.#read();
    this.#rest = this.#now.map((s) => ({ position: [...s.position], rotation: [...s.rotation] }));
    this.#down = this.#rest.map(() => false);
    this.#used = 0;
    this.#turn++;
    this.#clearedAt = null;
    this.#callout = null;
    this.#trace = [];
    this.#angle = clamp(38, this.#range.minAngle, this.#range.maxAngle);
    this.#power = 0.22;
    this.#arm = this.#drawn;
    this.#box = this.#bounds();
    for (const p of [...this.#dust, ...this.#sparks]) {
      p.age = p.life;
      p.position = this.#stowed;
    }
    this.#go(intro ? "intro" : "aim");
    this.#camera = this.#view(intro ? "close" : "wide");
    this.#updatePreview();
  }

  /** Out of sight below the ground, and close by so it doesn't stretch the shadow map. */
  get #stowed(): Vec3 {
    const p = this.#placed(this.#field.catapult.position);
    return [p[0], this.#field.ground.height - 2, p[2]];
  }

  get #stoneRadius(): number {
    const stone = this.#field.stones[0];
    return stone ? (stone.radius ?? stone.half[0]) : 0.36;
  }

  get #drawn(): number {
    return lerp(ARM.loaded, ARM.drawn, this.#power);
  }

  #go(phase: Phase): void {
    this.#phase = phase;
    this.#since = 0;
  }

  #read(): void {
    this.#now = this.#stage.blocks.map((id) => {
      const s = this.#stage.world.state(id)!;
      return { position: s.position, rotation: s.rotation };
    });
  }

  #emit(type: string, detail: string, strength?: number, moment?: string): void {
    this.#events.push({ time: this.#time, type, detail, ...(strength !== undefined && { strength }), ...(moment && { moment }) });
  }

  /** At most one of each kind of noise per `gap` seconds, so a collapse doesn't machine-gun. */
  #quiet(kind: string, gap: number): boolean {
    if ((this.#loud[kind] ?? -1) + gap > this.#time) return true;
    this.#loud[kind] = this.#time;
    return false;
  }

  // One step ------------------------------------------------------------------

  update(dt: number, input: StepInput): void {
    this.#time += dt;
    this.#since += dt;
    const fire = input.pressed("fire");
    if (input.pressed("retry") && this.#phase !== "intro") {
      this.#load(this.#level, false);
      return;
    }

    if (this.#phase === "intro") {
      if ((fire && this.#since > 0.3) || this.#since > INTRO) this.#go("aim");
    } else if (this.#phase === "aim") {
      this.#aim(dt, input);
      if (fire && this.#since > 0.2) {
        this.#go("throw");
        this.#emit("bounce", "The arm lets go", 0.9);
      }
    } else if (this.#phase === "throw") {
      if (this.#since >= ARM.swing) this.#launch();
    } else if ((this.#phase === "won" || this.#phase === "lost") && fire && this.#since > 0.9) {
      const won = this.#phase === "won";
      const next = won ? (this.#level + 1) % this.#field.castles.length : this.#level;
      this.#load(next, won);
      return;
    }

    this.#stage.world.step(dt);
    dragStones(this.#stage, this.#field.ground.height, this.#stoneRadius, dt);
    this.#read();
    this.#contacts(this.#stage.world.contacts());
    this.#count();

    this.#swing(dt);
    if (this.#phase === "flight") this.#follow(dt);
    else if (this.#phase === "aim" && this.#clearedAt === null && this.#crowns.total > 0 && this.#crowns.left === 0) this.#clearedAt = this.#time;
    if (this.#clearedAt !== null && this.#time - this.#clearedAt > 1.3 && (this.#phase === "flight" || this.#phase === "aim")) this.#win();

    this.#effects(dt);
    this.#updatePreview();
    this.#steerCamera(dt);
  }

  #aim(dt: number, input: StepInput): void {
    // A digital key starts slow for fine tuning and speeds up while held.
    const ramp = (axis: "pitch" | "power", value: number) => {
      if (Math.abs(value) < 0.99) {
        this.#held[axis] = 0;
        return value;
      }
      this.#held[axis] += dt;
      return value * clamp(0.3 + this.#held[axis] * 1.5, 0.3, 1.7);
    };
    const pitch = ramp("pitch", input.axis("pitch"));
    const power = ramp("power", input.axis("power"));
    this.#angle = clamp(this.#angle - pitch * CONFIG.angleSpeed * dt, this.#range.minAngle, this.#range.maxAngle);
    this.#power = clamp(this.#power + power * CONFIG.powerSpeed * dt, 0, 1);
  }

  #launch(): void {
    const stone = this.#field.stones[this.#used % Math.max(1, this.#field.stones.length)];
    if (stone) addStone(this.#stage, stone, this.#from, launchVelocity(this.#range, this.#angle, this.#power));
    this.#used++;
    this.#turn++;
    this.#calm = 0;
    this.#struck = false;
    this.#collapsed = false;
    this.#downBefore = this.#down.filter(Boolean).length;
    this.#trace = [this.#from];
    this.#traceAt = this.#time;
    this.#emit("swish", `Stone away at ${Math.round(this.#angle)}°, ${Math.round(this.#power * 100)}% power`, 1);
    this.#go("flight");
  }

  #swing(dt: number): void {
    if (this.#phase === "throw") {
      this.#arm = lerp(this.#drawn, ARM.release, smooth(this.#since / ARM.swing) ** 1.4);
    } else if (this.#phase === "flight" && this.#since < 0.5) {
      this.#arm = ARM.release + Math.sin(this.#since * 26) * 9 * (1 - this.#since * 2);
    } else {
      this.#arm = damp(this.#arm, this.#drawn, this.#phase === "aim" ? 0.1 : 0.3, dt);
    }
  }

  #contacts(contacts: Contact[]): void {
    const stones = new Set(this.#stage.stones);
    for (const c of contacts) {
      const byStone = stones.has(c.body) || stones.has(c.other);
      const block = this.#stage.blocks.indexOf(stones.has(c.body) ? c.other : c.body);
      if (byStone && block >= 0) {
        if (c.speed < 2 || this.#quiet("stone", 0.12)) continue;
        this.#struck = true;
        const strength = clamp(c.speed / 14, 0.25, 1);
        this.#emit("hit", `Stone strikes ${this.#castle.blocks[block]!.name}`, strength);
        this.#shake = Math.max(this.#shake, 0.16 * strength);
        this.#puff(c.point, 5, 0.5 + strength * 0.5);
      } else if (c.speed > (byStone ? 2.5 : 2.2)) {
        if (this.#quiet("rubble", 0.18)) continue;
        const strength = clamp(c.speed / 11, 0.2, 1);
        this.#emit("bounce", byStone ? "Stone lands" : "Timber and stone crash down", strength);
        if (c.speed > 3.2) {
          this.#puff(c.point, byStone ? 3 : 2, 0.35 + strength * 0.45);
          this.#shake = Math.max(this.#shake, 0.05 * strength);
        }
      }
    }
  }

  /** Notice blocks and crowns as they are knocked off. */
  #count(): void {
    if (this.#phase === "intro" || this.#phase === "lost") return;
    this.#castle.blocks.forEach((p, i) => {
      if (this.#down[i] || !knocked(this.#rest[i]!, this.#now[i]!)) return;
      this.#down[i] = true;
      if (!p.crown || this.#phase === "won") return;
      const { left } = this.#crowns;
      this.#emit("point", `${p.name} is down`, 0.9, "Crown knocked off");
      this.#callout = { text: "Crown down!", sub: left ? `${left} to go` : "The castle is yours", until: this.#time + 1.5 };
      this.#burst(this.#now[i]!.position);
    });
    const fallen = this.#down.filter(Boolean).length - this.#downBefore;
    if (this.#phase === "flight" && !this.#collapsed && fallen >= 6) {
      this.#collapsed = true;
      this.#emit("net", "The tower comes down", 1, "Big collapse");
      this.#shake = Math.max(this.#shake, 0.18);
      if (!this.#callout || this.#callout.until < this.#time) this.#callout = { text: "Big collapse!", until: this.#time + 1.3 };
    }
  }

  /** Watch the shot until the field is still, then hand the catapult back. */
  #follow(dt: number): void {
    const id = this.#stage.stones[this.#stage.stones.length - 1];
    const stone = id === undefined ? undefined : this.#stage.world.state(id);
    if (stone && !this.#struck && this.#time - this.#traceAt >= 0.075) {
      this.#traceAt = this.#time;
      this.#trace.push(stone.position);
    }
    if (this.#clearedAt === null && this.#crowns.total > 0 && this.#crowns.left === 0) this.#clearedAt = this.#time;
    if (this.#clearedAt !== null) return;
    const moving = this.#stage.blocks.some((block) => {
      const s = this.#stage.world.state(block)!;
      return !s.asleep && Math.hypot(...s.velocity) > 0.3;
    });
    const gone = !stone || stone.position[0] > this.#box.max[0] + 5 || stone.position[0] < this.#from[0] - 6;
    const slow = gone || (Math.hypot(...stone.velocity) < 0.8 && stone.position[1] < 40);
    this.#calm = !moving && slow ? this.#calm + dt : 0;
    if ((this.#since > 1 && this.#calm > 0.55) || (gone && this.#calm > 0.2) || this.#since > 7.5) {
      if (this.#used >= this.#range.stones) {
        this.#go("lost");
        this.#emit("fault", "Out of stones", 0.8);
      } else this.#go("aim");
    }
  }

  #win(): void {
    const spare = this.#range.stones - this.#used;
    const level = this.#level + 1;
    const moment = this.#used <= 1 ? `One stone takes level ${level}` : `Level ${level} cleared`;
    this.#emit("point", `${this.#castle.name} cleared with ${spare} stone${spare === 1 ? "" : "s"} left`, 1, moment);
    this.#callout = null;
    this.#go("won");
    const { max } = this.#box;
    for (let i = 0; i < 3; i++) this.#burst([this.#castle.origin[0] + i * 2.4, max[1] * 0.7 + i * 0.4, 0.5]);
  }

  result(): RunResult | null {
    if (this.#phase !== "won" && this.#phase !== "lost") return null;
    const won = this.#phase === "won";
    const blocks = this.#castle.blocks.filter((p, i) => !p.crown && this.#down[i]).length;
    const { left, total } = this.#crowns;
    const spare = this.#range.stones - this.#used;
    return {
      won,
      score: won ? 1000 + spare * 500 + blocks * 40 : (total - left) * 150 + blocks * 20,
      summary: won
        ? `Cleared ${this.#castle.name} with ${spare} stone${spare === 1 ? "" : "s"} left`
        : `Out of stones with ${left} crown${left === 1 ? "" : "s"} standing`,
      stats: { stonesUsed: this.#used, stonesLeft: spare, blocksDown: blocks, crownsDown: total - left },
    };
  }

  /** Drive the catapult through the same controls a person uses. */
  autopilot(input: VirtualInput, dt: number): void {
    const stone = this.#field.stones[this.#used % Math.max(1, this.#field.stones.length)];
    if (!stone) return;
    this.#gunner.play(
      input,
      {
        phase: this.#phase,
        since: this.#since,
        shots: this.#turn,
        angle: this.#angle,
        power: this.#power,
        range: this.#range,
        from: this.#from,
        field: this.#field,
        castle: this.#castle,
        rest: this.#rest,
        now: this.#now,
        spent: this.#stage.stones.map((id) => this.#stage.world.state(id)!),
        stone,
        physics: this.#physics,
      },
      dt,
    );
  }

  // Effects ---------------------------------------------------------------------

  #puff(at: Vec3, count: number, size: number): void {
    for (let n = 0; n < count && this.#dust.length; n++) {
      const p = this.#dust[this.#nextDust++ % this.#dust.length]!;
      p.position = [at[0] + this.#rng.range(-0.3, 0.3), at[1] + this.#rng.range(-0.15, 0.25), at[2] + this.#rng.range(-0.2, 0.6)];
      p.velocity = [this.#rng.range(-1.4, 1.4), this.#rng.range(0.1, 1.3), this.#rng.range(-0.6, 0.9)];
      p.age = 0;
      p.life = this.#rng.range(0.45, 0.85);
      p.size = size * this.#rng.range(0.6, 1.2);
    }
  }

  #burst(at: Vec3): void {
    const free = this.#sparks.filter((p) => p.age >= p.life).slice(0, 12);
    for (const p of free.length ? free : this.#sparks.slice(0, 12)) {
      p.position = [at[0], at[1] + 0.3, at[2] + 0.4];
      p.velocity = [this.#rng.range(-3.4, 3.4), this.#rng.range(2.2, 6.5), this.#rng.range(-1, 2.2)];
      p.age = 0;
      p.life = this.#rng.range(0.8, 1.4);
      p.size = this.#rng.range(0.7, 1.3);
    }
  }

  #effects(dt: number): void {
    for (const p of this.#dust) {
      if (p.age >= p.life) continue;
      p.age += dt;
      for (let i = 0; i < 3; i++) p.position[i] = p.position[i]! + p.velocity[i]! * dt;
      p.velocity[0] *= 1 - 2.5 * dt;
      p.velocity[2] *= 1 - 2.5 * dt;
    }
    for (const p of this.#sparks) {
      if (p.age >= p.life) continue;
      p.age += dt;
      p.velocity[1] -= 9 * dt;
      for (let i = 0; i < 3; i++) p.position[i] = p.position[i]! + p.velocity[i]! * dt;
    }
    this.#shake = damp(this.#shake, 0, 0.09, dt);
  }

  #updatePreview(): void {
    if (this.#phase !== "aim" || this.#options.guide === "off") {
      if (this.#phase !== "throw") this.#preview = [];
      return;
    }
    const velocity = launchVelocity(this.#range, this.#angle, this.#power);
    const long = this.#options.guide === "long";
    const obstacles = this.#castle.blocks.map((p, i) => obstacleOf(i, p, this.#now[i]!));
    const strike = firstStrike(this.#from, velocity, this.#stoneRadius, this.#field.ground.height, obstacles);
    const end = Math.max(0.15, Math.min(strike.time, long ? 5 : CONFIG.guideSeconds));
    const { samples } = this.#stage.world.predict(this.#probe, { position: this.#from, velocity, spin: [0, 0, 0], maxTime: end, maxBounces: 1, sampleEvery: 6 });
    this.#preview = samples.map((s) => s.position);
  }

  // Camera -----------------------------------------------------------------------

  #bounds(): { min: Vec3; max: Vec3 } {
    let right = -Infinity;
    let top = 3;
    this.#castle.blocks.forEach((p, i) => {
      const o = obstacleOf(i, p, this.#rest[i] ?? p);
      right = Math.max(right, o.x + o.w);
      top = Math.max(top, o.y + o.h);
    });
    const left = this.#placed(this.#field.catapult.position)[0] - 3.2;
    return { min: [left, this.#field.ground.height, 0], max: [Number.isFinite(right) ? right + 1.6 : left + 20, top, 0] };
  }

  /** Where the camera would rest: the whole field, or close on the castle. */
  #view(kind: "wide" | "close"): CameraPose {
    const { min, max } = this.#box;
    const z = this.#castle.origin[2];
    // Half the horizontal view per metre of distance, at the design aspect of 1.6.
    const spread = Math.tan((FOV * Math.PI) / 360) * 1.6;
    if (kind === "close") {
      const x = this.#castle.origin[0] + (max[0] - this.#castle.origin[0]) * 0.4;
      const distance = Math.max(13.5, max[1] * 2.8);
      // Aim high: the castle sits low enough for the title to clear its top.
      return { position: [x - distance * 0.22, max[1] * 0.55 + 2.4, z + distance], target: [x, max[1] * 0.48 + 1, z], fov: FOV };
    }
    const x = (min[0] + max[0]) / 2;
    const distance = Math.max(((max[0] - min[0]) / 2 / spread) * 0.94, (max[1] + 3) * 1.5);
    // Aim above the field's middle, so it sits low and the banners have sky behind them.
    const height = Math.max(2.4, max[1] * 0.42) + 1;
    return { position: [x - distance * 0.13, height + distance * 0.14, z + distance], target: [x, height, z], fov: FOV };
  }

  #steerCamera(dt: number): void {
    const wide = this.#view("wide");
    let want = wide;
    let half = 0.28;
    const blend = (other: CameraPose, t: number): CameraPose => ({
      position: [lerp(wide.position[0], other.position[0], t), lerp(wide.position[1], other.position[1], t), lerp(wide.position[2], other.position[2], t)],
      target: [lerp(wide.target[0], other.target[0], t), lerp(wide.target[1], other.target[1], t), lerp(wide.target[2], other.target[2], t)],
      fov: FOV,
    });
    if (this.#phase === "intro") {
      want = blend(this.#view("close"), 1 - smooth((this.#since - 0.9) / (INTRO - 1.1)));
      half = 0.12;
    } else if (this.#phase === "flight") {
      const id = this.#stage.stones[this.#stage.stones.length - 1];
      const stone = id === undefined ? undefined : this.#stage.world.state(id);
      const close = this.#view("close");
      if (stone) {
        const along = clamp((stone.position[0] - this.#from[0]) / Math.max(1, this.#castle.origin[0] - this.#from[0]), 0, 1);
        want = blend(close, this.#struck ? 0.62 : along * 0.55);
        if (!this.#struck) {
          const lift = Math.max(0, stone.position[1] - wide.target[1] - 2.5);
          want.target[1] += lift * 0.5;
          want.position[1] += lift * 0.35;
          want.position[2] += lift * 0.7;
        }
      }
      half = 0.24;
    } else if (this.#phase === "won") {
      want = blend(this.#view("close"), 0.75);
      half = 0.6;
    }
    this.#camera = {
      position: dampVec(this.#camera.position, want.position, half, dt),
      target: dampVec(this.#camera.target, want.target, half, dt),
      fov: FOV,
    };
  }

  // Presentation ---------------------------------------------------------------

  render(_alpha: number, pose: Pose): CameraPose {
    this.#field.castles.forEach((castle, level) => {
      const active = level === this.#level;
      if (castle.id) pose.set(castle.id, active ? castle.origin : this.#castle.origin, castle.euler, active ? castle.scale : 0);
      const frame: Frame = { position: castle.origin, rotation: quatFromEuler(castle.euler), scale: castle.scale };
      castle.blocks.forEach((p, i) => {
        const at = active ? this.#now[i]! : p;
        const local = within(frame, at.position, at.rotation);
        pose.set(p.id, local.position, eulerOfQuat(local.rotation), [p.scale[0] / castle.scale[0], p.scale[1] / castle.scale[1], p.scale[2] / castle.scale[2]]);
      });
    });
    if (this.#sceneryIds.length) pose.set(this.#sceneryIds[0]!, this.#shift, [0, 0, 0], 1);
    this.#renderCatapult(pose);
    this.#renderStones(pose);
    this.#renderDots(pose);
    for (const p of this.#dust) {
      const t = p.age / p.life;
      // The puff is a small ball grown large, so the renderer gives it few sides.
      pose.set(p.id, p.position, [0, 0, 0], t < 1 ? p.size * 3 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.12)) : 0);
    }
    for (const p of this.#sparks) {
      const t = p.age / p.life;
      pose.set(p.id, p.position, [p.age * 400, p.age * 300, 45], t < 1 ? p.size * (1 - t * t) : 0);
    }
    for (const e of this.#clouds) {
      const phase = e.position[0] * 0.37;
      pose.set(e.id, [e.position[0] + Math.sin(this.#time * 0.07 + phase) * 2.5, e.position[1], e.position[2]], e.rotation, e.scale);
    }
    const s = this.#shake;
    const t = this.#time;
    const { position, target, fov } = this.#camera;
    return {
      position: [position[0] + Math.sin(t * 83) * s, position[1] + Math.sin(t * 67) * s, position[2]],
      target: [target[0] + Math.sin(t * 71) * s * 0.4, target[1] + Math.sin(t * 97) * s * 0.4, target[2]],
      fov,
    };
  }

  #renderCatapult(pose: Pose): void {
    const catapult = this.#cannon;
    if (!catapult) return;
    const position = this.#placed(catapult.position);
    pose.set(catapult.id, position, catapult.rotation, catapult.scale);
    const arm = this.#field.catapult.arm;
    if (!arm) return;
    const frame: Frame = { position, rotation: quatFromEuler(catapult.rotation), scale: catapult.scale };
    const local = within(frame, this.#pivot, quatFromEuler([0, 0, this.#arm]));
    pose.set(arm.id, local.position, eulerOfQuat(local.rotation));
  }

  /** Fired stones lie where physics left them, the next one rides the cup and the rest wait in the pile. */
  #renderStones(pose: Pose): void {
    const nodes = this.#field.stones;
    if (!nodes.length) return;
    for (const stone of nodes) pose.set(stone.id, this.#stowed, [0, 0, 0], 0);
    const put = (n: number, position: Vec3, rotation: Quat) => {
      const stone = nodes[n % nodes.length]!;
      pose.set(stone.id, position, eulerOfQuat(rotation), stone.scale);
    };
    for (let n = this.#used + 1; n < Math.min(this.#range.stones, nodes.length); n++) put(n, this.#placed(nodes[n]!.position), nodes[n]!.rotation);
    this.#stage.stones.forEach((id, n) => {
      const s = this.#stage.world.state(id)!;
      put(n, s.position, s.rotation);
    });
    if (this.#used < this.#range.stones && (this.#phase === "aim" || this.#phase === "throw" || this.#phase === "intro" || (this.#phase === "flight" && this.#since > 0.9))) {
      const cup = cupAt(this.#arm);
      const pivot = this.#pivot;
      put(this.#used, [pivot[0] + cup[0], pivot[1] + cup[1] + this.#stoneRadius * 0.75, pivot[2] + cup[2]], [0, 0, 0, 1]);
    }
  }

  #renderDots(pose: Pose): void {
    const aim = this.#aimIds;
    const length = this.#preview.length;
    aim.forEach((id, i) => {
      const at = length > 1 ? ((i + 1) / aim.length) * (length - 1) : 0;
      const k = Math.floor(at);
      const a = this.#preview[k];
      const b = this.#preview[Math.min(length - 1, k + 1)];
      if (this.#phase !== "aim" || !a || !b) return pose.set(id, this.#stowed, [0, 0, 0], 0);
      const f = at - k;
      const fade = this.#options.guide === "long" ? 1 - (i / aim.length) * 0.35 : 1 - (i / aim.length) * 0.75;
      pose.set(id, [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)], [0, 0, 0], fade);
    });
    // The last shot's path stays up, so the next one can be corrected against it.
    this.#trailIds.forEach((id, i) => {
      const p = this.#trace.length > 1 ? this.#trace[i + 1] : undefined;
      if (!p) return pose.set(id, this.#stowed, [0, 0, 0], 0);
      pose.set(id, p, [0, 0, 0], 1);
    });
  }

  hud() {
    const { left, total } = this.#crowns;
    return siegeHud({
      phase: this.#phase,
      since: this.#since,
      level: this.#level + 1,
      levels: this.#field.castles.length,
      name: this.#castle.name,
      crowns: left,
      crownsTotal: total,
      stones: this.#range.stones - this.#used,
      stonesTotal: this.#range.stones,
      angle: this.#angle,
      power: this.#power,
      callout: this.#callout && this.#time < this.#callout.until ? this.#callout : null,
      touch: this.#touch,
    });
  }

  drainEvents(): GameEvent[] {
    const out = this.#events;
    this.#events = [];
    return out;
  }

  inspect(): Inspect {
    const id = this.#stage.stones[this.#stage.stones.length - 1];
    const stone = id === undefined ? undefined : this.#stage.world.state(id);
    const fixed = (v: number, digits = 2) => Number(v.toFixed(digits));
    return {
      catapult: {
        "angle deg": fixed(this.#angle, 1),
        "power %": fixed(this.#power * 100, 1),
        "launch m/s": fixed(Math.hypot(...launchVelocity(this.#range, this.#angle, this.#power)), 1),
      },
      stone: {
        "speed m/s": stone ? fixed(Math.hypot(...stone.velocity), 1) : 0,
        "height m": stone ? fixed(stone.position[1]) : 0,
        "distance m": stone ? fixed(stone.position[0] - this.#from[0], 1) : 0,
      },
      castle: {
        state: this.#phase,
        "crowns left": this.#crowns.left,
        "blocks down": this.#down.filter(Boolean).length,
        "blocks asleep": this.#stage.blocks.filter((b) => this.#stage.world.state(b)!.asleep).length,
      },
    };
  }
}

export default defineGame({
  title: "Tower Siege",
  actions: {
    buttons: {
      fire: { keys: ["Space", "KeyJ", "Enter"], pad: [0, 2, 7], label: "Fire" },
      retry: { keys: ["KeyR"], pad: [3], label: "Retry" },
    },
    axes: {
      pitch: { negative: ["KeyW", "ArrowUp"], positive: ["KeyS", "ArrowDown"], padAxis: 1, padNegative: [12], padPositive: [13], touch: "stick-y", assist: true },
      power: { negative: ["KeyA", "ArrowLeft"], positive: ["KeyD", "ArrowRight"], padAxis: 0, padNegative: [14], padPositive: [15], touch: "stick-x", assist: true },
    },
  },
  nodes: (entities) => {
    const driven = (e: Entity) =>
      e.levelOrder !== undefined ||
      e.rigidBody?.type === "dynamic" ||
      e.controller?.type === "catapult" ||
      e.controller?.type === "arm" ||
      e.id === "scenery" ||
      /^(aim_dot_|trail_dot_|dust_|spark_|cloud_)/.test(e.id);
    return entities.filter(driven).map((e) => e.id);
  },
  options: {
    level: { label: "Level", values: ["1", "2", "3"], default: "1" },
    guide: { label: "Aim guide", values: ["short", "long", "off"], default: "short" },
  },
  playtest: {
    runs: 4,
    maxSeconds: 90,
    options: { level: "1" },
    goals: [
      { metric: "winRate.expert", min: 0.75, label: "Strong players cannot take the first castle", raise: { key: "spareStones", by: 1 } },
      { metric: "winRate.beginner", min: 0.25, label: "Beginners never take the first castle", raise: { key: "spareStones", by: 1 } },
      { metric: "winRate.intermediate", min: 0.5, label: "Average players lose the first castle", raise: { key: "spareStones", by: 1 } },
      { metric: "blocksDown", min: 4, label: "Hits feel weak: little of the castle falls", raise: { key: "stoneWeight", by: 0.25 } },
      { metric: "winRate.beginner", max: 0.75, label: "The first castle barely challenges a beginner", lower: { key: "spareStones", by: -1 } },
      { metric: "stonesUsed", max: 1.75, label: "The first castle takes too many stones", lower: { key: "stoneWeight", by: 0.3 } },
    ],
  },
  create: (context) => new TowerSiege(context),
});
