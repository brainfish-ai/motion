// Domino Puzzler: mend a broken domino run with a handful of spares, then tip
// the red one and watch the chain reach the bell, the flag or the marble.

import {
  clamp,
  damp,
  defineGame,
  eulerFromBasis,
  rng,
  type CameraPose,
  type Entity,
  type GameContext,
  type GameEvent,
  type GameInstance,
  type HudModel,
  type Inspect,
  type Pose,
  type RunResult,
  type StepInput,
  type Vec3,
  type VirtualInput,
} from "@motion-sdk/game";
import type { PhysicsWorld } from "@motion-sdk/core/physics";

import { CONFIG, HANDS } from "./config";
import {
  blocked,
  eulerOfQuat,
  heading,
  levelNodes,
  localTurn,
  quatOfYaw,
  readLevels,
  solve,
  spin,
  standingHeight,
  toLocal,
  wrapYaw,
  yawOfQuat,
  type Level,
  type Piece,
  type Placement,
  type Quat,
  type Standing,
} from "./puzzle";
import { buildHud, type HudState } from "./ui";

/** Screen right and screen down on the table, for the camera's quarter turn. */
const AZIMUTH = -16;
const RIGHT: [number, number] = [Math.cos((AZIMUTH * Math.PI) / 180), -Math.sin((AZIMUTH * Math.PI) / 180)];
const DOWN: [number, number] = [Math.sin((AZIMUTH * Math.PI) / 180), Math.cos((AZIMUTH * Math.PI) / 180)];
/** Seconds between pressing Tip and the finger reaching the starter. */
const PUSH_AT = 0.55;
const DASHES = "chalk";

interface Shot {
  target: Vec3;
  distance: number;
  elevation: number;
  azimuth: number;
}

interface Run {
  world: PhysicsWorld;
  bodies: Map<number, Piece>;
  pieces: Map<string, number>;
  ball: number;
  goal: number;
  toppled: Set<string>;
  front: Vec3;
  quiet: number;
  pushed: boolean;
  goalAt: number | null;
  lastClick: number;
}

type Chore =
  | { kind: "drive"; x: number; z: number }
  | { kind: "turn"; yaw: number }
  | { kind: "tap"; action: string }
  | { kind: "wait"; seconds: number }
  /** Nudge along the line and try again when a piece would not go down. */
  | { kind: "check"; left: number; tries: number };

class DominoPuzzler implements GameInstance {
  readonly #context: GameContext;
  readonly #levels: Level[];
  readonly #chalk: Entity[];
  readonly #cursorSpeed: number;
  readonly #tour: boolean;
  readonly #random;

  #index = 0;
  #level!: Level;
  #dashes: { id: string; position: Vec3; rotation: Vec3; scale: Vec3 }[] = [];
  #survey!: PhysicsWorld;
  /** Movable pieces: `"home"` is where the scene has it, `null` is the tray. */
  #placed = new Map<string, Placement | "home" | null>();
  #lifted: { id: string; from: Placement | "home" } | null = null;
  #cursor = { x: 0, z: 0, yaw: 0 };
  #held = 0;
  #phase: HudState["phase"] = "place";
  #time = 0;
  #since = 0;
  #laidOut = 0;
  #attempts = 0;
  #run: Run | null = null;
  #events: GameEvent[] = [];
  #notice: { text: string; until: number } | null = null;
  #verdict = "";
  #won = false;
  #totals = { toppled: 0, placed: 0, attempts: 0, solved: 0, score: 0 };
  #shot!: Shot;
  #plan: Chore[] | null = null;
  #waited = 0;

  constructor(context: GameContext) {
    this.#context = context;
    this.#levels = readLevels(context.entities);
    if (!this.#levels.length) throw new Error("the scene has no level groups");
    this.#chalk = context.entities.filter((e) => e.controller?.type === DASHES);
    this.#cursorSpeed = context.entities.find((e) => e.controller?.type === "cursor")?.controller?.params.speed ?? 3;
    this.#tour = context.options.campaign === "tour";
    this.#random = rng(context.seed);
    this.#load(this.#tour ? 0 : clamp(Number(context.options.level ?? 1) - 1, 0, this.#levels.length - 1));
    this.#shot = this.#wanted();
  }

  setOptions(options: Record<string, string>): void {
    const index = clamp(Number(options.level ?? 1) - 1, 0, this.#levels.length - 1);
    if (!this.#tour && index !== this.#index) this.#load(index);
  }

  dispose(): void {
    this.#run?.world.free();
    this.#run = null;
    this.#survey.free();
  }

  // Setting up ------------------------------------------------------------------

  #load(index: number): void {
    this.#survey?.free();
    this.#index = index;
    this.#level = this.#levels[index]!;
    const { felt, solids } = this.#level;
    this.#survey = this.#context.physics.createWorld();
    this.#survey.plane([0, 1, 0], felt.top);
    for (const s of solids) this.#survey.box(s.half, { position: s.position, rotation: s.rotation });
    this.#layChalk();
    this.#attempts = 0;
    this.#laidOut = this.#time;
    this.#reset();
  }

  /** Back to placing, with the pieces as the level was laid out. */
  #reset(): void {
    this.#placed = new Map(
      this.#level.pieces
        .filter((p) => p.role === "gate" || p.role === "spare")
        .map((p) => [p.id, p.role === "gate" ? ("home" as const) : null]),
    );
    this.#edit();
    // Start somewhere clear of the run, so the first thing seen is the held domino.
    const { felt, route } = this.#level;
    for (const dz of [1.3, 0.3, -0.7, -1.7]) {
      this.#cursor = { x: felt.x, z: felt.z + dz, yaw: 0 };
      if (route.nearest(this.#cursor.x, this.#cursor.z).off > 0.8 && !this.#hover()) break;
    }
  }

  /** Back to placing with whatever is on the table. */
  #edit(): void {
    this.#run?.world.free();
    this.#run = null;
    this.#lifted = null;
    this.#plan = null;
    this.#phase = "place";
    this.#since = this.#time;
    this.#notice = null;
  }

  // Pieces ------------------------------------------------------------------------

  #piece(id: string): Piece {
    return this.#level.pieces.find((p) => p.id === id)!;
  }

  /** Where a piece stands on the table, or `null` while it is in the tray or hand. */
  #standing(piece: Piece): Placement | null {
    if (this.#lifted?.id === piece.id) return null;
    const placed = this.#placed.get(piece.id);
    if (placed === null) return null;
    if (placed !== undefined && placed !== "home") return placed;
    const [x, y, z] = piece.position;
    return { x, y: y - piece.half[1], z, yaw: yawOfQuat(piece.rotation) };
  }

  #onTable(): Standing[] {
    const out: Standing[] = [];
    for (const piece of this.#level.pieces) {
      const at = this.#standing(piece);
      if (at) out.push({ piece, at });
    }
    return out;
  }

  #spares(): Piece[] {
    return this.#level.pieces.filter((p) => p.role === "spare" && this.#placed.get(p.id) === null && this.#lifted?.id !== p.id);
  }

  /** The piece that Place would set down. */
  #hand(): Piece | null {
    return this.#lifted ? this.#piece(this.#lifted.id) : (this.#spares()[0] ?? null);
  }

  /** A movable piece under the cursor. */
  #hover(): Standing | null {
    if (this.#lifted) return null;
    for (const standing of this.#onTable()) {
      const { piece, at } = standing;
      if (piece.role !== "gate" && piece.role !== "spare") continue;
      const [ux, uz] = heading(at.yaw);
      const dx = this.#cursor.x - at.x;
      const dz = this.#cursor.z - at.z;
      if (Math.abs(dx * ux + dz * uz) < piece.half[0] + 0.1 && Math.abs(dz * ux - dx * uz) < piece.half[2] + 0.04) return standing;
    }
    return null;
  }

  #drop = (x: number, z: number): number => {
    const hit = this.#survey.raycast([x, 6, z], [0, -1, 0], 10);
    return hit ? hit.point[1] : this.#level.felt.top;
  };

  /** Where the held piece would land, snapped to the chalk line when close. */
  #preview(piece: Piece): Placement & { ok: boolean } {
    let { x, z, yaw } = this.#cursor;
    const on = this.#level.route.nearest(x, z);
    if (on.off <= CONFIG.magnet) {
      x = on.x;
      z = on.z;
      if (Math.abs(wrapYaw(yaw - on.yaw)) <= CONFIG.turnStep + 1) yaw = on.yaw;
    }
    const y = standingHeight(this.#level, piece, x, z, yaw, this.#drop);
    const at = { x, y: y ?? this.#drop(x, z), z, yaw };
    return { ...at, ok: y !== null && !blocked(this.#level, piece, at, this.#onTable()) };
  }

  // Playing ------------------------------------------------------------------------

  #say(type: string, strength = 0.6, moment?: string): void {
    this.#events.push({ time: this.#time, type, strength, ...(moment && { moment }) });
  }

  #warn(text: string): void {
    this.#notice = { text, until: this.#time + 1.6 };
    this.#say("fault", 0.35);
  }

  #place(): void {
    const hover = this.#hover();
    if (hover) {
      this.#lifted = { id: hover.piece.id, from: this.#placed.get(hover.piece.id) ?? "home" };
      this.#cursor = { x: hover.at.x, z: hover.at.z, yaw: hover.at.yaw };
      this.#say("swish", 0.4);
      return;
    }
    const piece = this.#hand();
    if (!piece) return this.#warn("No spares left");
    const at = this.#preview(piece);
    if (!at.ok) return this.#warn("No room to stand there");
    this.#placed.set(piece.id, { x: at.x, y: at.y, z: at.z, yaw: at.yaw });
    this.#lifted = null;
    this.#say("bounce", 0.7);
  }

  #takeBack(): void {
    if (this.#lifted) {
      const { id, from } = this.#lifted;
      this.#placed.set(id, this.#piece(id).role === "spare" ? null : from);
      this.#lifted = null;
    } else {
      const hover = this.#hover();
      if (!hover) return;
      this.#placed.set(hover.piece.id, hover.piece.role === "spare" ? null : "home");
    }
    this.#say("swish", 0.4);
  }

  #placing(dt: number, input: StepInput): void {
    const ax = input.axis("x");
    const az = input.axis("z");
    if (Math.abs(ax) > 0.001 || Math.abs(az) > 0.001) {
      this.#held += dt;
      // Starts gently so a tap nudges and holding travels.
      const speed = this.#cursorSpeed * clamp(0.4 + this.#held * 1.5, 0.4, 1);
      const { felt } = this.#level;
      this.#cursor.x = clamp(this.#cursor.x + (ax * RIGHT[0] + az * DOWN[0]) * speed * dt, felt.x - felt.halfX, felt.x + felt.halfX);
      this.#cursor.z = clamp(this.#cursor.z + (ax * RIGHT[1] + az * DOWN[1]) * speed * dt, felt.z - felt.halfZ, felt.z + felt.halfZ);
    } else this.#held = 0;
    if (input.pressed("rotate")) {
      this.#cursor.yaw = wrapYaw(this.#cursor.yaw - CONFIG.turnStep);
      this.#say("swish", 0.2);
    }
    if (input.pressed("rotateBack")) {
      this.#cursor.yaw = wrapYaw(this.#cursor.yaw + CONFIG.turnStep);
      this.#say("swish", 0.2);
    }
    if (input.pressed("place")) this.#place();
    if (input.pressed("remove")) this.#takeBack();
    if (input.pressed("retry")) {
      this.#reset();
      this.#say("swish", 0.5);
    }
    if (input.pressed("tip")) this.#tip();
  }

  #tip(): void {
    if (this.#lifted) this.#takeBack();
    const level = this.#level;
    const world = this.#context.physics.createWorld({ step: CONFIG.pace / 240 });
    const surface = (s: { friction: number; restitution: number }) => ({ friction: s.friction, restitution: s.restitution });
    world.plane([0, 1, 0], level.felt.top, { material: surface(level.felt) });
    for (const s of level.solids) world.box(s.half, { position: s.position, rotation: s.rotation, material: surface(s) });
    const goal = level.target ? world.box(level.target.half, { position: level.target.position, rotation: level.target.rotation, material: surface(level.target) }) : -1;
    const bodies = new Map<number, Piece>();
    const pieces = new Map<string, number>();
    for (const { piece, at } of this.#onTable()) {
      const own = this.#placed.get(piece.id);
      const moved = own !== undefined && own !== "home";
      const body = world.box(piece.half, {
        kind: "dynamic",
        mass: piece.mass,
        position: moved ? [at.x, at.y + piece.half[1], at.z] : piece.position,
        rotation: moved ? quatOfYaw(at.yaw) : piece.rotation,
        material: surface(piece),
      });
      bodies.set(body, piece);
      pieces.set(piece.id, body);
    }
    const marble = level.marble;
    const ball = marble
      ? world.sphere(marble.radius, { kind: "dynamic", mass: marble.mass, position: marble.position, material: surface(marble) })
      : -1;
    const start = level.pieces.find((p) => p.role === "starter") ?? level.pieces[0];
    this.#run = {
      world,
      bodies,
      pieces,
      ball,
      goal,
      toppled: new Set(),
      front: start ? [...start.position] : [level.felt.x, 0, level.felt.z],
      quiet: 0,
      pushed: false,
      goalAt: null,
      lastClick: 0,
    };
    this.#attempts++;
    this.#totals.attempts++;
    this.#totals.placed += [...this.#placed.values()].filter((p) => p !== null && p !== "home").length;
    this.#phase = "chain";
    this.#since = this.#time;
    this.#say("swish", 0.6);
  }

  /** The starter and the way the finger pushes it. */
  #starter(): { piece: Piece; dir: [number, number] } | null {
    const piece = this.#level.pieces.find((p) => p.role === "starter") ?? this.#level.pieces[0];
    if (!piece) return null;
    const { route } = this.#level;
    const s = route.nearest(piece.position[0], piece.position[2]).s;
    const from = route.at(s);
    const to = route.at(s + 0.4);
    const [ux, uz] = heading(yawOfQuat(piece.rotation));
    const sign = ux * (to.x - from.x) + uz * (to.z - from.z) < 0 ? -1 : 1;
    return { piece, dir: [ux * sign, uz * sign] };
  }

  #simulate(dt: number): void {
    const run = this.#run!;
    const level = this.#level;
    const elapsed = this.#time - this.#since;
    if (!run.pushed && elapsed >= PUSH_AT) {
      run.pushed = true;
      const start = this.#starter();
      const body = start && run.pieces.get(start.piece.id);
      if (start && body !== undefined && body !== null) {
        const [x, y, z] = start.piece.position;
        const push = CONFIG.push * start.piece.mass;
        run.world.applyImpulse(body, [start.dir[0] * push, 0, start.dir[1] * push], [x, y + start.piece.half[1] * 0.85, z]);
        this.#say("hit", 0.8, this.#phase === "chain" ? "First tip" : undefined);
      }
    }
    run.world.step(dt * CONFIG.pace);

    let still = true;
    for (const [body, piece] of run.bodies) {
      const s = run.world.state(body)!;
      if (!s.asleep && (Math.hypot(...s.velocity) > 0.06 || Math.hypot(...s.spin) > 0.35)) still = false;
      if (!run.toppled.has(piece.id) && spin(s.rotation, [0, 1, 0])[1] < 0.72) {
        run.toppled.add(piece.id);
        run.front = [...s.position];
        this.#totals.toppled++;
        if (run.toppled.size === Math.ceil(run.bodies.size / 2) && this.#phase === "chain") this.#say("hit", 0.9, "Halfway down the run");
      }
    }
    if (run.ball >= 0) {
      const s = run.world.state(run.ball)!;
      const speed = Math.hypot(...s.velocity);
      if (speed > 0.08) still = false;
      if (speed > 0.25) run.front = [...s.position];
      const { felt } = level;
      // The physics floor has no edge, so a marble that leaves the table stops there.
      if (Math.abs(s.position[0] - felt.x) > felt.halfX || Math.abs(s.position[2] - felt.z) > felt.halfZ) {
        run.world.setState(run.ball, { velocity: [0, 0, 0], spin: [0, 0, 0] });
      }
    }

    for (const contact of run.world.contacts()) {
      const marble = contact.body === run.ball || contact.other === run.ball;
      const goal = contact.body === run.goal || contact.other === run.goal;
      if (goal && (!level.target!.marble || marble)) this.#reach();
      else if (this.#time - run.lastClick > 0.05) {
        run.lastClick = this.#time;
        this.#say(marble ? "bounce" : "hit", clamp(contact.speed / 2.4, 0.15, 1));
      }
    }
    if (run.goalAt === null && this.#touching()) this.#reach();

    if (this.#phase !== "chain") return;
    run.quiet = run.pushed && still ? run.quiet + dt : 0;
    const arrived = run.goalAt !== null && this.#time - run.goalAt > 1.7;
    if (arrived || run.quiet > CONFIG.patience || elapsed > 24) this.#finish(run.goalAt !== null);
  }

  /** Whether the marble, or a fallen domino, overlaps the goal: slow leans make no contact report. */
  #touching(): boolean {
    const run = this.#run!;
    const target = this.#level.target;
    if (!target) return false;
    const [qx, qy, qz, qw] = target.rotation;
    const inside = (p: Vec3, grow: number) => {
      const local = spin([-qx, -qy, -qz, qw], [p[0] - target.position[0], p[1] - target.position[1], p[2] - target.position[2]]);
      return local.every((v, i) => Math.abs(v) <= target.half[i]! + grow);
    };
    if (target.marble) return run.ball >= 0 && inside(run.world.state(run.ball)!.position, this.#level.marble!.radius + 0.01);
    for (const [body, piece] of run.bodies) {
      const s = run.world.state(body)!;
      // Only a piece that has started to go can be touching it by falling.
      if (spin(s.rotation, [0, 1, 0])[1] > 0.995) continue;
      for (const a of [-1, 1]) {
        for (const b of [-1, 0, 1]) {
          const corner = spin(s.rotation, [a * piece.half[0], piece.half[1], b * piece.half[2]]);
          if (inside([s.position[0] + corner[0], s.position[1] + corner[1], s.position[2] + corner[2]], 0.025)) return true;
        }
      }
    }
    return false;
  }

  #reach(): void {
    const run = this.#run!;
    if (run.goalAt !== null || this.#phase !== "chain") return;
    run.goalAt = this.#time;
    this.#say("point", 1, this.#level.target?.cloth ? "The flag goes up" : "The bell rings");
  }

  #finish(won: boolean): void {
    const run = this.#run!;
    this.#won = won;
    this.#phase = won ? "won" : "lost";
    this.#since = this.#time;
    const count = run.toppled.size;
    if (won) {
      const spare = this.#spares().length;
      this.#totals.solved++;
      this.#totals.score += Math.max(100, 1000 - 150 * (this.#attempts - 1)) + 100 * spare;
      this.#verdict = `${count} dominoes, ${this.#attempts === 1 ? "first try" : `try ${this.#attempts}`}${spare ? `, ${spare} left over` : ""}`;
      this.#say("point", 0.8, `Solved ${this.#level.name}`);
    } else {
      this.#verdict = `It fell as far as domino ${count} of ${run.bodies.size}. Mend the gap there.`;
      this.#say("fault", 0.7);
    }
  }

  update(dt: number, input: StepInput): void {
    this.#time += dt;
    if (this.#phase === "place") this.#placing(dt, input);
    else {
      if (this.#run) this.#simulate(dt);
      if (this.#phase === "won") {
        if (input.pressed("retry")) {
          this.#attempts = 0;
          this.#reset();
        } else if (input.pressed("tip") || input.pressed("place")) this.#load((this.#index + 1) % this.#levels.length);
      } else if (this.#phase === "lost") {
        if (input.pressed("retry") || input.pressed("tip")) this.#edit();
      }
      if (this.#tour) this.#advance();
    }
    this.#aim(dt);
  }

  /** A play-test walks every level, giving each a few tries. */
  #advance(): void {
    if ((this.#phase !== "won" && this.#phase !== "lost") || this.#time - this.#since < 1.4) return;
    if (this.#phase === "lost" && this.#attempts < HANDS[this.#context.skill].attempts) this.#reset();
    else if (this.#index + 1 < this.#levels.length) this.#load(this.#index + 1);
    else {
      this.#phase = "done";
      this.#verdict = `${this.#totals.attempts} tips, ${this.#totals.toppled} dominoes down`;
    }
  }

  result(): RunResult | null {
    const t = this.#totals;
    const stats = { toppled: t.toppled, placed: t.placed, attempts: t.attempts, solved: t.solved };
    if (this.#tour) {
      if (this.#phase !== "done") return null;
      return { won: t.solved === this.#levels.length, score: t.score, summary: `Solved ${t.solved} of ${this.#levels.length} with ${t.attempts} tips`, stats };
    }
    if (this.#phase !== "won" && this.#phase !== "lost") return null;
    const summary = this.#won ? `${this.#level.name} solved: ${this.#verdict}` : `${this.#level.name}: the run stopped short`;
    return { won: this.#won, score: this.#won ? t.score : 0, summary, stats };
  }

  // The agent ------------------------------------------------------------------------

  #untouched(): boolean {
    return !this.#lifted && this.#level.pieces.every((p) => !this.#placed.has(p.id) || this.#placed.get(p.id) === (p.role === "gate" ? "home" : null));
  }

  #chores(): Chore[] {
    if (!this.#untouched()) return [{ kind: "tap", action: "retry" }];
    const level = this.#level;
    const hands = HANDS[this.#context.skill];
    const spare = level.pieces.find((p) => p.role === "spare");
    const fits = (s: number) => {
      const on = level.route.at(s);
      return !spare || standingHeight(level, spare, on.x, on.z, on.yaw, this.#drop) !== null;
    };
    const moves = solve(level, this.#onTable(), this.#spares().length, CONFIG.reach, fits);
    // Each failed try teaches the agent something.
    const care = 0.55 ** this.#attempts;
    const chores: Chore[] = [{ kind: "wait", seconds: 0.5 }];
    for (const move of moves) {
      if (this.#attempts === 0 && this.#random.next() < hands.miss) continue;
      const x = move.x + this.#random.normal() * hands.aim * care;
      const z = move.z + this.#random.normal() * hands.aim * care;
      let yaw = move.yaw;
      if (this.#random.next() < hands.twist * care) yaw += (this.#random.next() < 0.5 ? -2 : 2) * CONFIG.turnStep;
      if (move.id) {
        const at = this.#standing(this.#piece(move.id))!;
        chores.push({ kind: "drive", x: at.x, z: at.z }, { kind: "wait", seconds: 0.2 }, { kind: "tap", action: "place" });
      }
      chores.push(
        { kind: "drive", x, z },
        { kind: "turn", yaw },
        { kind: "wait", seconds: 0.25 },
        { kind: "check", left: -1, tries: 0 },
      );
    }
    chores.push({ kind: "wait", seconds: 0.7 }, { kind: "tap", action: "tip" });
    return chores;
  }

  autopilot(input: VirtualInput, dt: number): void {
    input.setAxis("x", 0);
    input.setAxis("z", 0);
    if (this.#phase === "won" || this.#phase === "lost") {
      if (!this.#tour && this.#time - this.#since > 2.5) input.tap(this.#phase === "won" ? "tip" : "retry");
      return;
    }
    if (this.#phase !== "place") return;
    this.#plan ??= this.#chores();
    const chore = this.#plan[0];
    if (!chore) return;
    const done = () => {
      this.#plan?.shift();
      this.#waited = 0;
    };
    this.#waited += dt;
    if (chore.kind === "wait") {
      if (this.#waited >= chore.seconds) done();
    } else if (chore.kind === "tap") {
      input.tap(chore.action);
      done();
      // The tap changes the table, so think again from what is there then.
      if (chore.action === "retry") this.#plan = null;
    } else if (chore.kind === "drive") {
      const { felt } = this.#level;
      const dx = clamp(chore.x, felt.x - felt.halfX, felt.x + felt.halfX) - this.#cursor.x;
      const dz = clamp(chore.z, felt.z - felt.halfZ, felt.z + felt.halfZ) - this.#cursor.z;
      if (Math.hypot(dx, dz) < 0.015 || this.#waited > 6) return done();
      let ax = (dx * RIGHT[0] + dz * RIGHT[1]) / (this.#cursorSpeed * 0.14);
      let az = (dx * DOWN[0] + dz * DOWN[1]) / (this.#cursorSpeed * 0.14);
      const size = Math.max(1, Math.hypot(ax, az));
      input.setAxis("x", ax / size);
      input.setAxis("z", az / size);
    } else if (chore.kind === "turn") {
      const delta = wrapYaw(chore.yaw - this.#cursor.yaw);
      if (Math.abs(delta) <= CONFIG.turnStep / 2 + 0.01) return done();
      if (this.#waited >= 0.12) {
        input.tap(delta < 0 ? "rotate" : "rotateBack");
        this.#waited = 0;
      }
    } else {
      const left = this.#spares().length + (this.#lifted ? 1 : 0);
      if (chore.left < 0) {
        chore.left = left;
        input.tap("place");
        this.#waited = 0;
      } else if (left < chore.left || chore.tries >= 5) done();
      else if (this.#waited > 0.15) {
        const on = this.#level.route.nearest(this.#cursor.x, this.#cursor.z);
        const next = this.#level.route.at(on.s + (chore.tries % 2 ? -1 : 1) * 0.09 * (chore.tries + 1));
        this.#plan.splice(0, 1, { kind: "drive", x: next.x, z: next.z }, { kind: "turn", yaw: next.yaw }, { kind: "check", left: -1, tries: chore.tries + 1 });
        this.#waited = 0;
      }
    }
  }

  // Camera -----------------------------------------------------------------------------

  #wanted(): Shot {
    const { felt, target } = this.#level;
    const run = this.#run;
    if (this.#phase === "chain" && run) {
      const goal = run.goalAt !== null && target ? target.position : null;
      // Look a little way down the run, so what falls next is already in frame.
      const ahead = this.#level.route.at(this.#level.route.nearest(run.front[0], run.front[2]).s + 0.9);
      const at: Vec3 = goal ?? [(run.front[0] + ahead.x) / 2, run.front[1], (run.front[2] + ahead.z) / 2];
      return { target: [at[0], at[1] * 0.6 + 0.15, at[2]], distance: goal ? 4.8 : 6.6, elevation: goal ? 30 : 38, azimuth: -27 };
    }
    if (this.#phase === "won" && target) return { target: [target.position[0], target.position[1], target.position[2]], distance: 5.6, elevation: 32, azimuth: -30 };
    if (this.#phase === "lost" && run) return { target: [run.front[0], felt.top + 0.2, run.front[2]], distance: 7.4, elevation: 46, azimuth: AZIMUTH };
    // Aimed a little toward the player, which keeps the tray clear of the prompt.
    return { target: [felt.x, felt.top - 0.25, felt.z + 0.62], distance: 14, elevation: 51, azimuth: AZIMUTH };
  }

  #aim(dt: number): void {
    const want = this.#wanted();
    const s = this.#shot;
    const half = this.#phase === "chain" ? 0.32 : 0.4;
    for (let i = 0; i < 3; i++) s.target[i] = damp(s.target[i]!, want.target[i]!, half, dt);
    s.distance = damp(s.distance, want.distance, half * 1.5, dt);
    s.elevation = damp(s.elevation, want.elevation, half * 1.5, dt);
    s.azimuth = damp(s.azimuth, want.azimuth, half * 1.5, dt);
  }

  // Drawing --------------------------------------------------------------------------------

  render(_alpha: number, pose: Pose): CameraPose {
    const level = this.#level;
    for (const other of this.#levels) {
      if (other === level) pose.set(level.id, level.origin, eulerOfQuat(level.turn), level.scale);
      // Hidden levels fold away under this one so they cast no shadows and add no bounds.
      else pose.set(other.id, [level.origin[0], level.felt.top - 1, level.origin[2]], [0, 0, 0], 0);
    }
    const put = (id: string, position: Vec3, rotation: Quat, scale: Vec3) => pose.set(id, toLocal(level, position), localTurn(level, rotation), scale);
    const run = this.#run;
    const hand = this.#phase === "place" ? this.#hand() : null;
    const preview = hand ? this.#preview(hand) : null;
    const hover = this.#phase === "place" ? this.#hover() : null;

    for (const piece of level.pieces) {
      const body = run?.pieces.get(piece.id);
      if (run && body !== undefined) {
        const s = run.world.state(body)!;
        put(piece.id, s.position, s.rotation, piece.scale);
        continue;
      }
      const own = this.#placed.get(piece.id);
      if (this.#lifted?.id === piece.id && preview) {
        put(piece.id, [preview.x, preview.y + piece.half[1] + 0.34 + Math.sin(this.#time * 4) * 0.03, preview.z], quatOfYaw(preview.yaw), piece.scale);
      } else if (own && own !== "home") {
        put(piece.id, [own.x, own.y + piece.half[1], own.z], quatOfYaw(own.yaw), piece.scale);
      } else {
        // The next spare rises out of the tray to say "this one".
        const raise = hand?.id === piece.id && !this.#lifted ? 0.14 + Math.sin(this.#time * 4) * 0.025 : 0;
        put(piece.id, [piece.position[0], piece.position[1] + raise, piece.position[2]], piece.rotation, piece.scale);
      }
    }
    this.#drawMarble(put, run);
    this.#drawGoal(put, run);
    for (const dash of this.#dashes) pose.set(dash.id, dash.position, dash.rotation, dash.scale);
    this.#drawCursor(pose, hand && !hover ? preview : null, hover);
    this.#drawFinger(pose, run);

    const { target, distance, elevation, azimuth } = this.#shot;
    const e = (elevation * Math.PI) / 180;
    const a = (azimuth * Math.PI) / 180;
    return {
      position: [target[0] + Math.sin(a) * Math.cos(e) * distance, target[1] + Math.sin(e) * distance, target[2] + Math.cos(a) * Math.cos(e) * distance],
      target: [...target],
      fov: 33,
    };
  }

  #drawMarble(put: (id: string, p: Vec3, q: Quat, s: Vec3) => void, run: Run | null): void {
    const marble = this.#level.marble;
    if (!marble) return;
    const s = run && run.ball >= 0 ? run.world.state(run.ball)! : null;
    put(marble.id, s ? s.position : marble.position, s ? s.rotation : [0, 0, 0, 1], marble.scale);
  }

  #drawGoal(put: (id: string, p: Vec3, q: Quat, s: Vec3) => void, run: Run | null): void {
    const target = this.#level.target;
    if (!target) return;
    const since = run?.goalAt !== null && run ? this.#time - run.goalAt! : null;
    if (target.cloth) {
      const rise = since === null ? 0 : clamp(since / 1.1, 0, 1);
      const [x, y, z] = target.cloth.position;
      const wave = since === null ? 0 : Math.sin(this.#time * 9) * 9 * rise;
      put(target.cloth.id, [x, y + 0.92 * rise * (2 - rise), z], quatOfYaw(wave), target.cloth.scale);
      put(target.id, target.position, target.rotation, target.scale);
      return;
    }
    // A bell swings from the pin above it.
    const swing = since === null ? 0 : Math.sin(since * 11) * 0.5 * Math.exp(-since * 1.5);
    const arm = target.half[1] + 0.2;
    const [x, y, z] = target.position;
    const tilt: Quat = [0, 0, Math.sin(swing / 2), Math.cos(swing / 2)];
    put(target.id, [x + Math.sin(swing) * arm, y + arm - Math.cos(swing) * arm, z], swing ? tilt : target.rotation, target.scale);
  }

  /** The dashes follow the pins, so moving a pin redraws the line. */
  #layChalk(): void {
    const level = this.#level;
    const dashes = this.#chalk.filter((e) => e.level === level.id);
    const step = level.route.length / Math.max(1, dashes.length);
    this.#dashes = dashes.map((dash, i) => {
      const on = level.route.at((i + 0.5) * step);
      const y = this.#drop(on.x, on.z) + 0.004;
      return { id: dash.id, position: toLocal(level, [on.x, y, on.z]), rotation: localTurn(level, quatOfYaw(on.yaw)), scale: dash.scale };
    });
  }

  #drawCursor(pose: Pose, preview: (Placement & { ok: boolean }) | null, hover: Standing | null): void {
    const hide = (id: string) => pose.set(id, [this.#level.felt.x, -1, this.#level.felt.z], [0, 0, 0], 0);
    if (this.#phase !== "place") {
      for (const id of ["cursor", "cursor_bad", "cursor_ring", "cursor_arrow"]) hide(id);
      return;
    }
    const at = hover?.at ?? preview ?? { x: this.#cursor.x, y: this.#drop(this.#cursor.x, this.#cursor.z), z: this.#cursor.z, yaw: this.#cursor.yaw };
    const pulse = 1 + Math.sin(this.#time * 5) * 0.04;
    pose.set("cursor_ring", [at.x, at.y + 0.015, at.z], [0, 0, 0], hover ? pulse * 1.15 : pulse);
    for (const [id, show] of [
      ["cursor", preview?.ok === true],
      ["cursor_bad", preview?.ok === false],
    ] as const) {
      if (show) pose.set(id, [at.x, at.y + 0.4, at.z], [0, at.yaw, 0]);
      else hide(id);
    }
    if (!preview) return hide("cursor_arrow");
    // The arrow points the way the run travels through this spot.
    const on = this.#level.route.nearest(at.x, at.z);
    const ahead = this.#level.route.at(on.s + 0.3);
    const here = this.#level.route.at(on.s - 0.1);
    let [ux, uz] = heading(at.yaw);
    if (ux * (ahead.x - here.x) + uz * (ahead.z - here.z) < 0) [ux, uz] = [-ux, -uz];
    const dir: Vec3 = [ux, 0, uz];
    const side: Vec3 = [-uz, 0, ux];
    const turn = eulerFromBasis(side, dir, [side[1] * dir[2] - side[2] * dir[1], side[2] * dir[0] - side[0] * dir[2], side[0] * dir[1] - side[1] * dir[0]]);
    pose.set("cursor_arrow", [at.x + ux * 0.34, at.y + 0.05, at.z + uz * 0.34], turn);
  }

  #drawFinger(pose: Pose, run: Run | null): void {
    const start = this.#starter();
    const elapsed = this.#time - this.#since;
    if (!run || !start || this.#phase !== "chain" || elapsed > PUSH_AT + 0.5) {
      pose.set("finger", [this.#level.felt.x, -1, this.#level.felt.z], [0, 0, 0], 0);
      return;
    }
    const reach = elapsed < PUSH_AT ? 0.55 * (1 - (elapsed / PUSH_AT) ** 2) : (elapsed - PUSH_AT) * 1.4;
    const [x, y, z] = start.piece.position;
    const back = start.piece.half[0] + 0.24 + reach;
    const yaw = (Math.atan2(-start.dir[1], start.dir[0]) * 180) / Math.PI;
    pose.set("finger", [x - start.dir[0] * back, y + start.piece.half[1] * 0.8, z - start.dir[1] * back], [0, yaw, 0]);
  }

  // Words ------------------------------------------------------------------------------------

  hud(): HudModel {
    const hover = this.#phase === "place" ? this.#hover() : null;
    return buildHud({
      level: this.#index + 1,
      levels: this.#levels.length,
      name: this.#level.name,
      spares: this.#spares().length,
      tries: this.#phase === "place" ? this.#attempts + 1 : this.#attempts,
      phase: this.#phase,
      age: this.#time - this.#laidOut,
      touch: this.#context.touch,
      cursor: this.#lifted ? "lifted" : hover ? "piece" : this.#spares().length ? "spare" : "empty",
      notice: this.#notice && this.#time < this.#notice.until ? this.#notice.text : null,
      verdict: this.#verdict,
      solved: this.#totals.solved,
    });
  }

  drainEvents(): GameEvent[] {
    const out = this.#events;
    this.#events = [];
    return out;
  }

  inspect(): Inspect {
    return {
      puzzle: { level: this.#level.name, phase: this.#phase, spares: this.#spares().length, tries: this.#attempts },
      chain: { fallen: this.#run?.toppled.size ?? 0, standing: this.#onTable().length },
      cursor: { x: Math.round(this.#cursor.x * 100) / 100, z: Math.round(this.#cursor.z * 100) / 100, turn: Math.round(this.#cursor.yaw) },
    };
  }
}

const CURSOR_NODES = ["cursor", "cursor_bad", "cursor_ring", "cursor_arrow", "finger"];

export default defineGame({
  title: "Domino Puzzler",
  actions: {
    buttons: {
      place: { keys: ["Space", "KeyJ"], pad: [0], label: "Place" },
      rotate: { keys: ["KeyE", "KeyK"], pad: [5, 2], label: "Turn" },
      tip: { keys: ["Enter"], pad: [3], label: "Tip it!" },
      remove: { keys: ["Backspace", "KeyX", "KeyL"], pad: [1], label: "Take back" },
      rotateBack: { keys: ["KeyQ"], pad: [4], label: "Turn back" },
      retry: { keys: ["KeyR"], pad: [8], label: "Start over" },
    },
    axes: {
      x: { negative: ["KeyA", "ArrowLeft"], positive: ["KeyD", "ArrowRight"], padAxis: 0, padNegative: [14], padPositive: [15], touch: "stick-x" },
      z: { negative: ["KeyW", "ArrowUp"], positive: ["KeyS", "ArrowDown"], padAxis: 1, padNegative: [12], padPositive: [13], touch: "stick-y" },
    },
  },
  nodes: (entities) => [...levelNodes(readLevels(entities)), ...entities.filter((e) => e.controller?.type === DASHES).map((e) => e.id), ...CURSOR_NODES],
  options: { level: { label: "Level", values: ["1", "2", "3"], default: "1" } },
  playtest: {
    runs: 3,
    maxSeconds: 150,
    options: { campaign: "tour" },
    goals: [
      { metric: "winRate.expert", min: 0.75, label: "A careful player cannot finish every run", raise: { key: "push", by: 0.05 } },
      { metric: "solved", min: 1.5, label: "Players solve too few levels", raise: { key: "magnet", by: 0.04 } },
      { metric: "winRate.beginner", max: 0.75, label: "Beginners breeze through", lower: { key: "magnet", by: -0.03 } },
      { metric: "attempts", max: 7, label: "Too many retries", lower: { key: "magnet", by: 0.04 } },
    ],
  },
  create: (context) => new DominoPuzzler(context),
});
