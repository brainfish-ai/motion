// Street Tennis: one player against the computer on a floodlit street court.
//
// Every swing, yours, the agent's or the opponent's, goes through the same
// steps: press, measure how far the press was from the ideal moment, solve for
// the racket that would send the ball to the aim point, then let mistiming turn
// that racket and the impact model decide where the ball really goes.
//
// The published page carries only the entities with components; drop the next
// line if the game starts reading plain objects.
// @entities components

import type { Contact, PhysicsWorld } from "@motion-sdk/core/physics";
import { alignY, clamp, defineGame, FollowCamera, lerp, mix, rng, sub, yawVec, type GameContext, type GameEvent, type GameInstance, type Inspect, type Pose, type RunResult, type StepInput, type VirtualInput, type Vec3 } from "@motion-sdk/game";

import { Brain, findIntercept, forehandSign, type Aim, type BallPath, type Button, type Intent } from "./ai";
import { AthleteRig, athleteId, athleteNodes, STROKE_TAIL, type AthleteFrame, type Stroke, type StrokeKind } from "./characters";
import { AGENT_SKILLS, PLAYERS, SKILLS, TUNING, type Difficulty, type Skill } from "./config";
import {
  addCourtColliders,
  COURT,
  halfSign,
  insideBox,
  insideSingles,
  otherSide,
  receivingSpot,
  serviceBox,
  servingSpot,
  type Side,
} from "./court";
import { addBall, BALL, inBounds, kmh, mistime, racketFor, rpm, solveShot, STRINGS, type ShotKind, type ShotSpec } from "./physics";
import { awardPoint, deuceCourt, newScore, pointLabel, type Score } from "./rules";
import { buildHud, type Call, type Tone } from "./ui";

type Phase = "intro" | "ready" | "toss" | "rally" | "point" | "over";

const BUTTONS: Button[] = ["flat", "topspin", "slice", "lob"];
const TRAIL = 6;
/** Used when the player object has no controller component. */
const FOOTWORK = { speed: 5, acceleration: 24, reach: 1.38 };
/** Drawn radius: well over life size, or the ball is a few pixels across and unreadable. */
const BALL_DRAW = 0.092;

interface Swing {
  shot: ShotKind;
  kind: StrokeKind;
  forehand: boolean;
  pressedAt: number;
  contactAt: number;
  /** Seconds early (negative) or late (positive). */
  error: number;
  aim: Aim;
  contact: Vec3;
  normal: Vec3;
  done: boolean;
}

interface Athlete {
  side: Side;
  x: number;
  z: number;
  px: number;
  pz: number;
  vx: number;
  vz: number;
  swing: Swing | null;
  prepared: boolean;
  hop: number;
  rig: AthleteRig;
}

const athlete = (side: Side): Athlete => ({
  side,
  x: 0,
  z: halfSign(side) * (COURT.halfLength + 0.4),
  px: 0,
  pz: halfSign(side) * (COURT.halfLength + 0.4),
  vx: 0,
  vz: 0,
  swing: null,
  prepared: false,
  hop: 9,
  rig: new AthleteRig(side),
});

const facing = (side: Side): number => (side === "near" ? 180 : 0);

class StreetTennis implements GameInstance {
  readonly #world: PhysicsWorld;
  readonly #ball: number;
  readonly #rng;
  #difficulty: Difficulty;
  #score: Score = newScore("near");
  #phase: Phase = "intro";
  #phaseTime = 0;
  #time = 0;
  #near = athlete("near");
  #far = athlete("far");
  #brain: Brain;
  #agent: Brain;
  #path: BallPath = { start: 0, bounces: 0, samples: [], contacts: [] };
  /** Who struck the ball last, and what has happened to it since. */
  #hitter: Side | null = null;
  #hitAt = 0;
  #bounces = 0;
  #netTouched = false;
  #serving = false;
  #rally = 0;
  #toss = { at: 0, ideal: 0, jitter: 0, agentJitter: 0 };
  #call: Call | null = null;
  #timing: { error: number; label: string; tone: Tone; until: number } | null = null;
  #note: string | null = null;
  #events: GameEvent[] = [];
  #ballNow: Vec3 = [0, 1, 12];
  #ballBefore: Vec3 = [0, 1, 12];
  #trail: Vec3[] = [];
  #held = true;
  #lastHit = { shot: "-", speed: 0, spin: 0, timing: 0, racket: 0 };
  // Low behind your shoulder: mostly it slides with you and barely turns,
  // which keeps the court steady while you run.
  #camera = new FollowCamera({
    rest: { position: [2.1, 2.6, 20.5], target: [-0.15, 0.72, 0], fov: 28 },
    follow: [0.64, 0.52],
    look: [0.44, 0.34],
    halfLife: 0.3,
  });

  readonly #touch: boolean;
  readonly #agentSkill: Skill;
  /** Footwork and reach, from the player's controller component. */
  readonly #player: { speed: number; acceleration: number; reach: number };
  readonly #opponentPace: number;
  /** A play-test run is one game rather than the whole match. */
  readonly #oneGame: boolean;
  #tally = { points: 0, shots: 0, firstServes: 0, firstFaults: 0, doubleFaults: 0, errors: 0, near: 0, far: 0 };

  constructor({ physics, seed, options, touch, skill, entities }: GameContext) {
    this.#touch = touch ?? false;
    this.#agentSkill = AGENT_SKILLS[skill];
    const entity = (id: string) => entities.find((e) => e.id === id);
    const player = entity(athleteId("near"))?.controller?.params ?? {};
    this.#player = { ...FOOTWORK, ...player };
    this.#opponentPace = entity(athleteId("far"))?.controller?.params.speed_scale ?? 1;
    this.#oneGame = options.length === "game";
    this.#world = physics.createWorld();
    addCourtColliders(this.#world);
    this.#ball = addBall(this.#world, entity("ball")?.rigidBody);
    this.#rng = rng(seed);
    this.#difficulty = (options.difficulty as Difficulty) ?? "club";
    this.#brain = new Brain("far", SKILLS[this.#difficulty], rng(seed + 7));
    this.#agent = new Brain("near", this.#agentSkill, rng(seed + 13));
    this.#setUpPoint();
    this.#phase = "intro";
  }

  setOptions(options: Record<string, string>): void {
    this.#difficulty = (options.difficulty as Difficulty) ?? this.#difficulty;
    this.#brain.skill = SKILLS[this.#difficulty];
  }

  dispose(): void {
    this.#world.free();
  }

  // Flow -------------------------------------------------------------------

  #go(phase: Phase): void {
    this.#phase = phase;
    this.#phaseTime = 0;
  }

  #setUpPoint(): void {
    const server = this.#score.server;
    const deuce = deuceCourt(this.#score);
    const spot = servingSpot(server, deuce);
    const back = receivingSpot(server, deuce);
    for (const a of [this.#near, this.#far]) {
      const [x, z] = a.side === server ? spot : back;
      Object.assign(a, { x, z, px: x, pz: z, vx: 0, vz: 0, swing: null, prepared: false, hop: 9 });
      a.rig.reset();
    }
    this.#hitter = null;
    this.#bounces = 0;
    this.#netTouched = false;
    this.#serving = false;
    this.#rally = 0;
    this.#held = true;
    this.#trail = [];
    this.#brain.reset();
    this.#agent.reset();
    this.#holdBall();
    this.#ballBefore = this.#ballNow;
    this.#go("ready");
  }

  #restartMatch(): void {
    this.#score = newScore("near");
    this.#tally = { points: 0, shots: 0, firstServes: 0, firstFaults: 0, doubleFaults: 0, errors: 0, near: 0, far: 0 };
    this.#call = null;
    this.#timing = null;
    this.#note = null;
    this.#setUpPoint();
  }

  #athlete(side: Side): Athlete {
    return side === "near" ? this.#near : this.#far;
  }

  #holdBall(): void {
    const server = this.#athlete(this.#score.server);
    const hand = yawVec([0.16, 1.02, 0.44], facing(server.side));
    this.#ballNow = [server.x + hand[0], hand[1], server.z + hand[2]];
    this.#world.setState(this.#ball, { position: this.#ballNow, velocity: [0, 0, 0], spin: [0, 0, 0] });
    this.#world.enable(this.#ball, false);
  }

  #tossBall(): void {
    const server = this.#athlete(this.#score.server);
    const position: Vec3 = [
      server.x + forehandSign(server.side) * 0.22,
      1.9,
      server.z - halfSign(server.side) * 0.42,
    ];
    this.#world.enable(this.#ball, true);
    this.#world.setState(this.#ball, { position, velocity: [0, 4.35, 0], spin: [0, 0, 0] });
    this.#held = false;
    this.#predict();
    const fall = this.#path.samples.find((s) => s.velocity[1] < 0 && s.position[1] < 2.66);
    const skill = server.side === "far" ? this.#brain.skill : this.#agentSkill;
    this.#toss = {
      at: this.#time,
      ideal: this.#time + (fall?.time ?? 0.62),
      jitter: this.#rng.normal() * skill.timing * 0.9,
      agentJitter: this.#rng.normal() * this.#agentSkill.timing * 0.7,
    };
    this.#go("toss");
  }

  #predict(): void {
    const p = this.#world.predict(this.#ball, { maxTime: 3, maxBounces: Math.max(1, 2 - this.#bounces), sampleEvery: 3 });
    this.#path = { start: this.#time, bounces: this.#bounces, samples: p.samples, contacts: p.contacts };
  }

  #award(winner: Side, reason: string): void {
    if (this.#phase === "point" || this.#phase === "over") return;
    const ace = this.#serving && reason === "" && winner === this.#score.server && this.#rally === 1;
    const result = awardPoint(this.#score, winner, TUNING.gamesToWin);
    const name = PLAYERS[winner].name;
    const tone: Tone = winner === "near" ? "good" : "bad";
    const points = `${pointLabel(this.#score, "near")} - ${pointLabel(this.#score, "far")}`;
    const tally = this.#tally;
    tally.points++;
    tally.shots += this.#rally;
    tally[winner]++;
    if (reason === "Double fault") tally.doubleFaults++;
    if (reason === "Out" || reason === "Net") tally.errors++;
    const moment = ace ? `Ace from ${name}` : this.#rally >= 7 ? `${this.#rally} shot rally, point ${name}` : result.game ? `Game ${name}` : undefined;
    const title = ace ? "Ace" : reason || `Point ${name}`;
    let sub = reason || ace ? `Point ${name}  ${points}` : points;
    if (result.game) sub = `Game ${name}  ${this.#score.games.near} - ${this.#score.games.far}`;
    this.#call = { text: title, sub, tone, until: this.#time + 1.9 };
    // "what happened: who won it"; the play-test reads both halves.
    this.#events.push({ time: this.#time, type: "point", detail: `${ace ? "Ace" : reason || "Point"}: ${name}`, strength: 0.7, ...(moment && { moment }) });
    this.#go("point");
    if (result.match) {
      this.#call = { text: `${name} wins`, sub: `${this.#score.games.near} - ${this.#score.games.far} games`, tone, until: Infinity };
      this.#go("over");
    }
  }

  result(): RunResult | null {
    const { games, winner } = this.#score;
    if (!(winner || (this.#oneGame && games.near + games.far > 0))) return null;
    const t = this.#tally;
    const per = (n: number, of: number) => (of ? n / of : 0);
    const won = games.near > games.far;
    return {
      won,
      score: t.near,
      summary: `${PLAYERS.near.name} ${won ? "won" : "lost"}, ${t.near} points to ${t.far}`,
      stats: {
        shots: per(t.shots, t.points),
        firstFaults: per(t.firstFaults, t.firstServes),
        doubleFaults: per(t.doubleFaults, t.points),
        errors: per(t.errors, t.points),
      },
    };
  }

  #fault(reason: string): void {
    if (this.#phase === "point" || this.#phase === "over") return;
    if (this.#score.serveNumber === 1) this.#tally.firstFaults++;
    this.#events.push({ time: this.#time, type: "fault", detail: reason });
    if (this.#score.serveNumber >= 2) {
      this.#award(otherSide(this.#score.server), "Double fault");
      return;
    }
    this.#score.serveNumber = 2;
    this.#call = { text: reason, sub: "Second serve", tone: "warn", until: this.#time + 1.3 };
    this.#go("point");
  }

  #let(): void {
    this.#events.push({ time: this.#time, type: "fault", detail: "Let" });
    this.#call = { text: "Let", sub: "Serve again", tone: "neutral", until: this.#time + 1.2 };
    this.#go("point");
  }

  // One step ---------------------------------------------------------------

  update(dt: number, input: StepInput): void {
    this.#time += dt;
    this.#phaseTime += dt;
    const pressed = BUTTONS.find((b) => input.pressed(b));

    if (this.#phase === "intro") {
      if (pressed || this.#phaseTime > 3.5) this.#go("ready");
    } else if (this.#phase === "over") {
      if (pressed && this.#phaseTime > 0.8) this.#restartMatch();
    } else if (this.#phase === "point") {
      if (this.#phaseTime > (this.#call?.text === "Fault" ? 1.1 : 1.9)) this.#setUpPoint();
    }

    const server = this.#score.server;
    if (this.#phase === "ready") {
      if (server === "near" && pressed) this.#tossBall();
      else if (server === "far" && this.#phaseTime > 1.3) this.#tossBall();
    } else if (this.#phase === "toss") {
      if (server === "near" && pressed && !this.#near.swing) this.#serve(this.#near, pressed, this.#aimFrom(input));
      const far = this.#far;
      if (server === "far" && !far.swing && this.#time + TUNING.windup >= this.#toss.ideal + this.#toss.jitter) {
        const r = this.#rng.next();
        const shot: Button = this.#score.serveNumber === 2 ? "topspin" : r < 0.6 ? "flat" : r < 0.8 ? "slice" : "topspin";
        this.#serve(far, shot, { x: this.#rng.range(-1, 1), depth: 0 });
      }
      // A toss nobody swings at is caught and tried again.
      const ball = this.#world.state(this.#ball)!;
      if (!this.#athlete(server).swing && ball.velocity[1] < 0 && ball.position[1] < 1.4) {
        this.#held = true;
        this.#holdBall();
        this.#go("ready");
      }
    } else if (this.#phase === "rally" && pressed && this.#hitter === "far" && !this.#near.swing) {
      this.#swing(this.#near, pressed, this.#aimFrom(input));
    }

    const far = this.#thinkFar();
    this.#move(this.#near, dt, input.axis("x"), input.axis("z"), this.#player.speed);
    this.#move(this.#far, dt, far.x, far.z, this.#brain.skill.speed * this.#opponentPace);
    if (far.press && this.#phase === "rally" && this.#hitter === "near" && !this.#far.swing) {
      this.#swing(this.#far, far.press, far.aim);
    }

    this.#ballBefore = this.#ballNow;
    if (this.#held) this.#holdBall();
    else {
      this.#world.step(dt);
      this.#ballNow = this.#world.state(this.#ball)!.position;
    }
    this.#judge(this.#world.contacts());
    for (const a of [this.#near, this.#far]) this.#advanceSwing(a, input);

    if (!this.#held && (this.#phase === "rally" || this.#phase === "point")) {
      this.#trail.unshift(this.#ballNow);
      if (this.#trail.length > TRAIL * 2) this.#trail.pop();
    }
    if (this.#phase === "rally") {
      if (!inBounds(this.#ballNow) || this.#time - this.#hitAt > 7) {
        const hitter = this.#hitter ?? server;
        this.#award(this.#bounces > 0 ? hitter : otherSide(hitter), this.#bounces > 0 ? "" : "Out");
      }
    }
    // Backing off the baseline pulls the camera back with you, so your feet stay in view.
    const depth = this.#near.z - COURT.halfLength - 0.5;
    this.#camera.update([this.#near.x, 0, depth > 0 ? depth * 1.8 : depth], dt);
  }

  #view(side: Side): Parameters<Brain["think"]>[0] {
    const me = this.#athlete(side);
    const other = this.#athlete(otherSide(side));
    return {
      now: this.#time,
      me: { x: me.x, z: me.z, swinging: me.swing !== null },
      opponent: { x: other.x, z: other.z },
      incoming: this.#phase === "rally" && this.#hitter === otherSide(side),
      hitAt: this.#hitAt,
      mustBounce: this.#serving && this.#bounces === 0,
      path: this.#path,
      windup: TUNING.windup,
    };
  }

  #thinkFar(): Intent {
    const still: Intent = { x: 0, z: 0, press: null, aim: { x: 0, depth: 0 } };
    if (this.#phase !== "rally") return still;
    return this.#brain.think(this.#view("far"));
  }

  /** Drive the near player through the same controls a person uses. */
  autopilot(input: VirtualInput): void {
    let x = 0;
    let z = 0;
    const server = this.#score.server;
    if (this.#phase === "intro" && this.#phaseTime > 0.9) input.tap("flat");
    else if (this.#phase === "over" && this.#phaseTime > 5) input.tap("flat");
    else if (this.#phase === "ready" && server === "near" && this.#phaseTime > 0.9) input.tap("flat");
    else if (this.#phase === "toss" && server === "near" && !this.#near.swing) {
      const aim = { x: this.#score.points.near % 2 === 0 ? -0.8 : 0.7 };
      x = aim.x;
      if (this.#time + TUNING.windup >= this.#toss.ideal + this.#toss.agentJitter) {
        input.tap(this.#score.serveNumber === 2 ? "topspin" : "flat");
      }
    } else if (this.#phase === "rally") {
      const intent = this.#agent.think(this.#view("near"));
      const swing = this.#near.swing;
      // While swinging the stick aims; otherwise it runs.
      if (swing && !swing.done) {
        x = intent.aim.x;
        z = -intent.aim.depth;
      } else {
        x = intent.x;
        z = intent.z;
      }
      if (intent.press) input.tap(intent.press);
    }
    input.setAxis("x", x);
    input.setAxis("z", z);
  }

  #aimFrom(input: StepInput): Aim {
    return { x: input.axis("x"), depth: -input.axis("z") };
  }

  #move(a: Athlete, dt: number, x: number, z: number, speed: number): void {
    a.px = a.x;
    a.pz = a.z;
    const serving = a.side === this.#score.server && (this.#phase === "ready" || this.#phase === "toss" || this.#phase === "intro");
    let tx = x * speed;
    let tz = z * speed;
    const len = Math.hypot(tx, tz);
    if (len > speed) {
      tx *= speed / len;
      tz *= speed / len;
    }
    const swing = a.swing;
    if (swing && !swing.done) {
      // Footwork into the shot: a little help toward the ideal stance.
      const side = forehandSign(a.side) * (swing.forehand ? 1 : -1);
      const sx = swing.contact[0] - side * 0.82 - a.x;
      const sz = swing.contact[2] + halfSign(a.side) * 0.4 - a.z;
      const left = Math.max(0.05, swing.contactAt - this.#time);
      const help = swing.kind === "serve" ? 0 : Math.min(speed * 0.7, Math.hypot(sx, sz) / left);
      const d = Math.hypot(sx, sz) || 1;
      tx = tx * 0.2 + (sx / d) * help;
      tz = tz * 0.2 + (sz / d) * help;
    }
    if (a.side === this.#score.server && this.#phase === "toss") tx = tz = 0;
    const max = this.#player.acceleration * dt;
    a.vx += clamp(tx - a.vx, -max, max);
    a.vz += clamp(tz - a.vz, -max, max);
    a.x += a.vx * dt;
    a.z += a.vz * dt;
    const half = halfSign(a.side);
    a.x = clamp(a.x, -8.2, 8.2);
    a.z = half * clamp(a.z * half, 0.9, 15.6);
    if (serving) {
      const deuce = deuceCourt(this.#score);
      const right = (a.side === "near" ? 1 : -1) * (deuce ? 1 : -1);
      a.x = right * clamp(a.x * right, 0.25, COURT.singlesHalf - 0.15);
      a.z = half * (COURT.halfLength + 0.35);
      a.vz = 0;
    }
    a.hop += dt;
    a.rig.step(dt, this.#frame(a, a.x, a.z));
  }

  // Swings ------------------------------------------------------------------

  /** When the ball will be best placed for `a`, searching the next moments. */
  #sweetSpot(a: Athlete): { time: number; position: Vec3; forehand: boolean; volley: boolean } | null {
    const half = halfSign(a.side);
    const f = forehandSign(a.side);
    const floor = this.#path.contacts.filter((c) => c.surface === "plane").map((c) => c.time);
    const mustBounce = this.#serving && this.#bounces === 0;
    let best: { time: number; position: Vec3; forehand: boolean; volley: boolean } | null = null;
    let cost = Infinity;
    for (const s of this.#path.samples) {
      const time = this.#path.start + s.time;
      const ahead = time - this.#time;
      if (ahead < 0.02) continue;
      if (ahead > 0.85) break;
      const bounced = this.#path.bounces + floor.filter((t) => t <= s.time).length;
      if (bounced >= 2) break;
      const [x, y, z] = s.position;
      if ((mustBounce && bounced === 0) || z * half < 0.15) continue;
      const forehand = (x - a.x) * f > -0.35;
      const dx = x - (a.x + f * (forehand ? 0.82 : -0.82));
      const dz = z - (a.z - half * 0.4);
      const dy = y - clamp(y, 0.65, 1.4);
      const c = dx * dx + dz * dz + dy * dy * 2 + (y - 1) * (y - 1) * 0.06;
      if (c < cost) {
        cost = c;
        best = { time, position: s.position, forehand, volley: bounced === 0 };
      }
    }
    return best;
  }

  #swing(a: Athlete, shot: Button, aim: Aim): void {
    const spot = this.#sweetSpot(a);
    const ideal = spot?.time ?? this.#time + TUNING.windup + TUNING.earlyWindow * 2;
    const error = this.#time + TUNING.windup - ideal;
    const forehand = spot?.forehand ?? true;
    const volley = (spot?.volley ?? false) && Math.abs(a.z) < 6.2;
    const early = error < -TUNING.earlyWindow;
    a.swing = {
      shot,
      kind: volley ? "volley" : forehand ? "forehand" : "backhand",
      forehand,
      pressedAt: this.#time,
      contactAt: early ? this.#time + TUNING.windup : Math.max(ideal, this.#time + 0.08),
      error,
      aim,
      contact: spot && !early ? spot.position : [a.x + forehandSign(a.side) * 0.8, 1, a.z - halfSign(a.side) * 0.4],
      normal: [0, 0.15, -halfSign(a.side)],
      done: false,
    };
  }

  #serve(a: Athlete, shot: Button, aim: Aim): void {
    if (this.#score.serveNumber === 1) this.#tally.firstServes++;
    const at = Math.max(this.#toss.ideal, this.#time + 0.08);
    const sample = this.#path.samples.find((s) => this.#path.start + s.time >= at);
    const kind: ShotKind = shot === "topspin" ? "kick" : shot === "slice" ? "slice" : "serve";
    a.swing = {
      shot: kind,
      kind: "serve",
      forehand: true,
      pressedAt: this.#time,
      contactAt: at,
      error: this.#time + TUNING.windup - this.#toss.ideal,
      aim,
      contact: sample?.position ?? this.#ballNow,
      normal: [0, -0.1, -halfSign(a.side)],
      done: false,
    };
  }

  #advanceSwing(a: Athlete, input: StepInput): void {
    const swing = a.swing;
    if (!swing) return;
    // Aim can still be adjusted until the racket arrives.
    if (a.side === "near" && !swing.done) {
      const aim = this.#aimFrom(input);
      if (Math.abs(aim.x) > 0.2 || Math.abs(aim.depth) > 0.2) swing.aim = aim;
    }
    if (!swing.done && this.#time >= swing.contactAt) {
      swing.done = true;
      this.#strike(a, swing);
    }
    if (this.#time - swing.contactAt > STROKE_TAIL) {
      a.swing = null;
      a.prepared = false;
    }
  }

  #spec(a: Athlete, swing: Swing, quality: "perfect" | "good" | "poor", volley: boolean): ShotSpec {
    const human = a.side === "near";
    const skill: Skill = human ? this.#agentSkill : this.#brain.skill;
    // Long rallies get faster and wilder, and a stretched player sprays.
    const pressure = clamp((this.#rally - 3) / 9, 0, 1);
    const stretch = swing.kind === "serve" ? 0 : clamp(Math.hypot(a.vx, a.vz) / 5 - 0.25, 0, 0.75) + clamp(Math.hypot(swing.contact[0] - a.x, swing.contact[2] - a.z) - 1, 0, 0.55);
    const strain = (stretch + pressure * 0.8) * (human ? 0.9 : 0.45 + skill.aim * 0.55);
    const pace = (human ? 1 : skill.pace) * (quality === "perfect" ? 1.07 : quality === "good" ? 1 : 0.9) * (1 + pressure * 0.12) * (1 - stretch * 0.16);
    const sloppy = quality === "poor" ? Math.min(1, (Math.abs(swing.error) - TUNING.goodWindow) / 0.12 + 0.25) : 0;
    const noise = (human ? 0.22 : skill.aim * 0.45) + sloppy * TUNING.mistimeSpread + strain * 1.35;
    const target = halfSign(otherSide(a.side));
    const { x, depth } = swing.aim;

    if (swing.kind === "serve") {
      const box = serviceBox(a.side, deuceCourt(this.#score));
      const first = this.#score.serveNumber === 1;
      const speed = (first ? TUNING.firstServeSpeed : TUNING.secondServeSpeed) * pace;
      const wide = clamp(x, -1, 1) * (first ? 1.5 : 1);
      const margin = first ? 0.35 : 0.6;
      const spread = noise * (first ? 0.55 : 0.35);
      const tx = clamp((box.xMin + box.xMax) / 2 + wide, box.xMin + margin, box.xMax - margin) + this.#rng.normal() * spread;
      const tz = target * (first ? 5.5 : 4.9) + this.#rng.normal() * spread;
      const kind = swing.shot as ShotKind;
      return {
        kind: kind === "slice" ? "serve" : kind,
        target: [tx, tz],
        speed: kind === "kick" ? speed * 0.84 : kind === "slice" ? speed * 0.9 : speed,
        topspin: kind === "kick" ? 300 : kind === "slice" ? 40 : first ? 60 : 160,
        sidespin: kind === "slice" ? 220 * forehandSign(a.side) : 0,
      };
    }

    const shot = swing.shot as Button;
    const drop = shot === "slice" && depth < -0.5;
    const deep = depth >= 0 ? lerp(8.5, 10.6, clamp(depth, 0, 1)) : lerp(8.5, 5, clamp(-depth, 0, 1));
    const tz = (drop ? 3.2 : shot === "lob" ? 10.4 : deep) + this.#rng.normal() * noise * 0.7;
    const tx = clamp(x, -1, 1) * 3.7 + this.#rng.normal() * noise;
    const speed = { flat: TUNING.flatSpeed, topspin: TUNING.topspinSpeed, slice: TUNING.sliceSpeed, lob: 14 }[shot];
    const topspin = { flat: 45, topspin: TUNING.topspinRate, slice: -TUNING.sliceRate, lob: 160 }[shot];
    return {
      kind: shot,
      target: [tx, target * tz],
      speed: speed * pace * (volley ? 0.72 : 1) * (drop ? 0.75 : 1),
      topspin: volley ? topspin * 0.4 : drop ? topspin * 0.6 : topspin,
      sidespin: 0,
    };
  }

  #strike(a: Athlete, swing: Swing): void {
    const ball = this.#world.state(this.#ball)!;
    const p = ball.position;
    const serve = swing.kind === "serve";
    const abs = Math.abs(swing.error);
    const live = serve ? this.#phase === "toss" : this.#phase === "rally" && this.#hitter !== a.side && this.#bounces < 2;
    const reach = Math.hypot(p[0] - a.x, p[2] - a.z);
    const timed = serve ? abs <= 0.24 : swing.error >= -TUNING.earlyWindow && swing.error <= TUNING.lateWindow;
    const reachable = serve ? p[1] > 1.6 : reach <= this.#player.reach && p[1] > 0.12 && p[1] < 2.85 && p[2] * halfSign(a.side) > 0;
    const label = (text: string, tone: Tone) => {
      if (a.side === "near") this.#timing = { error: swing.error, label: text, tone, until: this.#time + 1.2 };
    };

    if (!live || !timed || !reachable) {
      this.#events.push({ time: this.#time, type: "swish", detail: `${PLAYERS[a.side].name} misses` });
      if (!live) return;
      label(!timed ? (swing.error < 0 ? "Too early" : "Too late") : "Out of reach", "bad");
      // A swing and a miss on the serve is a fault.
      if (serve) this.#fault("Fault");
      return;
    }

    const quality = abs <= TUNING.perfectWindow ? "perfect" : abs <= TUNING.goodWindow ? "good" : "poor";
    label(
      quality === "perfect" ? "Perfect" : quality === "good" ? "Good" : swing.error < 0 ? "Early" : "Late",
      quality === "perfect" ? "good" : quality === "good" ? "accent" : "warn",
    );
    const volley = swing.kind === "volley";
    const spec = this.#spec(a, swing, quality, volley);
    let racket = racketFor(ball.velocity, ball.spin, solveShot(this.#world, this.#ball, p, spec));
    if (quality !== "perfect") {
      const error = clamp(swing.error, -0.16, 0.16) * (quality === "good" ? 0.25 : serve ? 0.5 : 0.9);
      racket = mistime(racket, error, this.#rng.normal() * (quality === "good" ? 0.2 : 0.7));
    }
    this.#world.strike(this.#ball, { normal: racket.normal, velocity: racket.velocity, material: STRINGS });
    const after = this.#world.state(this.#ball)!;
    swing.contact = p;
    swing.normal = racket.normal;

    this.#hitter = a.side;
    this.#hitAt = this.#time;
    this.#bounces = 0;
    this.#netTouched = false;
    this.#serving = serve;
    this.#rally++;
    this.#trail = [];
    this.#predict();
    const other = this.#athlete(otherSide(a.side));
    if (Math.hypot(other.vx, other.vz) < 2.5) other.hop = 0;
    const speed = kmh(after.velocity);
    const spin = rpm(after.spin);
    const name = serve ? `${swing.shot === "kick" ? "kick" : swing.shot === "slice" ? "slice" : "flat"} serve` : `${swing.kind} ${swing.shot}`;
    this.#lastHit = { shot: `${PLAYERS[a.side].name} ${name}`, speed, spin, timing: Math.round(swing.error * 1000), racket: Math.hypot(...racket.velocity) };
    const strength = clamp(speed / 140, 0.2, 1);
    this.#events.push({ time: this.#time, type: "hit", detail: `${PLAYERS[a.side].name} ${name} ${speed} km/h, ${spin} rpm`, strength });
    if (quality === "perfect") this.#camera.shake(0.03 + strength * 0.04);
    if (serve) {
      this.#note = `${this.#score.serveNumber === 1 ? "Serve" : "Second serve"}  ${speed} km/h`;
      this.#go("rally");
    } else if (this.#rally >= 4) this.#note = `Rally ${this.#rally}`;
  }

  // Line calls --------------------------------------------------------------

  #judge(contacts: Contact[]): void {
    let changed = false;
    for (const c of contacts) {
      if (c.body !== this.#ball) continue;
      const hitter = this.#hitter;
      if (c.surface === "net" || c.surface === "netCord") {
        this.#netTouched = true;
        changed = true;
        this.#events.push({ time: this.#time, type: "net", detail: "Ball hits the net", strength: clamp(c.speed / 15, 0.2, 1) });
        continue;
      }
      if (c.speed > 0.8) {
        this.#events.push({
          time: this.#time,
          type: "bounce",
          detail: c.surface === "plane" ? `Bounce, ${rpm(c.spin)} rpm` : "Fence",
          strength: clamp(c.speed / 12, 0.15, 1),
        });
      }
      if (this.#phase !== "rally" || !hitter) continue;
      changed = true;
      if (c.surface !== "plane") {
        if (this.#bounces === 0) {
          if (this.#serving) this.#fault("Fault");
          else this.#award(otherSide(hitter), "Out");
        } else this.#award(hitter, "");
        continue;
      }
      this.#bounces++;
      if (this.#bounces === 1) {
        const ownSide = c.point[2] * halfSign(hitter) > 0;
        if (this.#serving) {
          const good = !ownSide && insideBox(c.point, serviceBox(hitter, deuceCourt(this.#score)));
          if (!good) this.#fault(this.#netTouched && ownSide ? "Net" : "Fault");
          else if (this.#netTouched) this.#let();
        } else if (ownSide) this.#award(otherSide(hitter), this.#netTouched ? "Net" : "Short");
        else if (!insideSingles(c.point, otherSide(hitter))) this.#award(otherSide(hitter), "Out");
      } else if (this.#bounces === 2) this.#award(hitter, "");
    }
    if (changed && this.#phase === "rally" && this.#bounces < 2) this.#predict();
  }

  // Presentation -------------------------------------------------------------

  #frame(a: Athlete, x: number, z: number): AthleteFrame {
    const serverNow = a.side === this.#score.server;
    const holding = serverNow && this.#held && (this.#phase === "ready" || this.#phase === "intro");
    let stroke: Stroke | null = null;
    const swing = a.swing;
    if (swing) {
      let t = this.#time - swing.contactAt;
      if (a.prepared) t = Math.max(t, -0.29);
      stroke = { kind: swing.kind, forehand: swing.forehand, t, contact: swing.contact, normal: swing.normal };
    } else {
      stroke = this.#anticipate(a);
    }
    const yaw = facing(a.side) + (stroke ? 0 : clamp(a.vx * 2.2, -12, 12) * halfSign(a.side));
    return {
      x,
      z,
      yaw,
      velocity: [a.vx, a.vz],
      stroke,
      hop: a.hop,
      holding,
      tossing: serverNow && this.#phase === "toss",
      look: this.#ballNow,
      time: this.#time,
      relaxed: (this.#phase === "intro" || this.#phase === "over" || this.#phase === "point") && Math.hypot(a.vx, a.vz) < 0.6,
    };
  }

  /** Take the racket back while the ball is on its way, before any press. */
  #anticipate(a: Athlete): Stroke | null {
    if (this.#phase === "toss" && a.side === this.#score.server) {
      const s = this.#path.samples.find((p) => this.#path.start + p.time >= this.#toss.ideal);
      a.prepared = true;
      return { kind: "serve", forehand: true, t: Math.min(-0.16, this.#time - this.#toss.ideal), contact: s?.position ?? this.#ballNow, normal: [0, 0, -halfSign(a.side)] };
    }
    if (this.#phase !== "rally" || this.#hitter !== otherSide(a.side)) {
      a.prepared = false;
      return null;
    }
    const found = findIntercept(this.#path, a.side, { from: [a.x, a.z], speed: this.#player.speed, now: this.#time, mustBounce: this.#serving && this.#bounces === 0 });
    const ahead = found ? found.time - this.#time : 9;
    if (!found || ahead > 0.55 || Math.hypot(found.position[0] - a.x, found.position[2] - a.z) > 3) {
      a.prepared = false;
      return null;
    }
    a.prepared = true;
    const volley = found.volley && Math.abs(a.z) < 6.2;
    return {
      kind: volley ? "volley" : found.forehand ? "forehand" : "backhand",
      forehand: found.forehand,
      t: Math.min(-0.16, -ahead),
      contact: found.position,
      normal: [0, 0.15, -halfSign(a.side)],
    };
  }

  render(alpha: number, pose: Pose) {
    for (const a of [this.#near, this.#far]) {
      a.rig.pose(pose, this.#frame(a, lerp(a.px, a.x, alpha), lerp(a.pz, a.z, alpha)));
    }
    const ball = mix(this.#ballBefore, this.#ballNow, alpha);
    pose.set("ball", ball, [0, 0, 0], BALL_DRAW / BALL.radius);
    const height = Math.max(0, ball[1]);
    const soft = clamp(1 - height / 6, 0.25, 1);
    pose.set("ball_shadow", [ball[0], 0.012, ball[2]], [0, 0, 0], [soft, 1, soft]);
    const moving = this.#trail.length > 2 && this.#phase === "rally";
    for (let i = 0; i < TRAIL; i++) {
      const at = this.#trail[i * 2 + 1];
      const before = this.#trail[i * 2 + 2];
      if (!moving || !at || !before) pose.set(`trail_${i}`, [0, -2, 0], [0, 0, 0], 0);
      else {
        const along = sub(at, before);
        const len = Math.hypot(...along);
        const fast = clamp(len * 5, 0, 1) * (1 - i / TRAIL);
        pose.set(`trail_${i}`, mix(before, at, 0.5), alignY(along), [fast, Math.max(0.01, len * 1.1), fast]);
      }
    }
    const landing = this.#landing();
    if (landing) {
      const pulse = 1 + Math.sin(this.#time * 10) * 0.08;
      pose.set("landing_ring", [landing[0], 0.015, landing[2]], [0, 0, 0], [pulse, 1, pulse]);
    } else pose.set("landing_ring", [0, -2, 0], [0, 0, 0], 0);
    return this.#camera.view();
  }

  /** Where the ball will first bounce on your side, to help you get there. */
  #landing(): Vec3 | null {
    if (this.#phase !== "rally" || this.#hitter !== "far" || this.#bounces > 0 || this.#difficulty === "pro") return null;
    const c = this.#path.contacts.find((k) => k.surface === "plane");
    return c && c.point[2] > 0 && (insideSingles(c.point, "near") || this.#serving) ? c.point : null;
  }

  hud() {
    let call = this.#call;
    if (this.#phase === "intro") {
      call = { text: "Street Tennis", sub: `First to ${TUNING.gamesToWin} games. ${this.#touch ? "Tap Flat to play, aim with the stick." : "Press J to play, aim with the movement keys."}`, tone: "neutral", until: Infinity };
    } else if (this.#phase === "ready" && (!call || this.#time >= call.until) && this.#score.server === "near" && this.#phaseTime > 0.2) {
      call = { text: this.#score.serveNumber === 2 ? "Second serve" : "Your serve", sub: this.#touch ? "Tap Flat to toss, then hit at the top" : "J to toss, then hit at the top", tone: "neutral", until: this.#time + 0.1 };
    }
    let timing = this.#timing;
    // The serve meter runs live during your toss.
    if (this.#phase === "toss" && this.#score.server === "near" && !this.#near.swing) {
      timing = { error: this.#time + TUNING.windup - this.#toss.ideal, label: "Serve: press in the green", tone: "neutral", until: this.#time + 0.1 };
    }
    return buildHud({
      score: this.#score,
      difficulty: this.#difficulty[0]!.toUpperCase() + this.#difficulty.slice(1),
      call,
      now: this.#time,
      timing,
      note: this.#note,
      phase: this.#phase,
      rally: this.#rally,
      yourServe: this.#score.server === "near",
      touch: this.#touch,
    });
  }

  drainEvents(): GameEvent[] {
    const out = this.#events;
    this.#events = [];
    return out;
  }

  inspect(): Inspect {
    const ball = this.#world.state(this.#ball)!;
    const fixed = (v: number, digits = 2) => Number(v.toFixed(digits));
    return {
      ball: {
        "speed km/h": kmh(ball.velocity),
        "spin rpm": rpm(ball.spin),
        "height m": fixed(ball.position[1]),
        position: `${fixed(ball.position[0])}, ${fixed(ball.position[2])}`,
        bounces: this.#bounces,
      },
      "last hit": {
        shot: this.#lastHit.shot,
        "speed km/h": this.#lastHit.speed,
        "spin rpm": this.#lastHit.spin,
        "timing ms": this.#lastHit.timing,
        "racket m/s": fixed(this.#lastHit.racket, 1),
      },
      match: {
        state: this.#phase,
        rally: this.#rally,
        server: PLAYERS[this.#score.server].name,
        games: `${this.#score.games.near} - ${this.#score.games.far}`,
        opponent: this.#difficulty,
      },
    };
  }
}

export default defineGame({
  title: "Street Tennis",
  actions: {
    buttons: {
      flat: { keys: ["KeyJ"], pad: [0], label: "Flat" },
      topspin: { keys: ["KeyK", "Space"], pad: [2], label: "Spin" },
      slice: { keys: ["KeyL"], pad: [1], label: "Slice" },
      lob: { keys: ["KeyI"], pad: [3], label: "Lob" },
    },
    axes: {
      x: { negative: ["KeyA", "ArrowLeft"], positive: ["KeyD", "ArrowRight"], padAxis: 0, padNegative: [14], padPositive: [15], touch: "stick-x", assist: true },
      z: { negative: ["KeyW", "ArrowUp"], positive: ["KeyS", "ArrowDown"], padAxis: 1, padNegative: [12], padPositive: [13], touch: "stick-y", assist: true },
    },
  },
  nodes: [
    "ball",
    "ball_shadow",
    ...Array.from({ length: TRAIL }, (_, i) => `trail_${i}`),
    "landing_ring",
    ...athleteNodes("near"),
    ...athleteNodes("far"),
  ],
  options: { difficulty: { label: "Opponent", values: ["rookie", "club", "pro"], default: "club" } },
  playtest: {
    runs: 4,
    maxSeconds: 240,
    options: { difficulty: "club", length: "game" },
    goals: [
      { metric: "doubleFaults", max: 0.08, label: "Too many points end in a double fault", lower: { key: "secondServeSpeed", by: -2 } },
      { metric: "winRate.beginner", min: 0.15, label: "Beginners never take a game off the club opponent", raise: { key: "goodWindow", by: 0.02 } },
      { metric: "winRate.expert", min: 0.5, label: "Strong players cannot beat the club opponent", raise: { key: "goodWindow", by: 0.02 } },
      { metric: "shots", max: 9, label: "Rallies run long", lower: { key: "goodWindow", by: -0.02 } },
      { metric: "shots", min: 3.5, label: "Points end early", raise: { key: "goodWindow", by: 0.02 } },
      { metric: "firstFaults", max: 0.4, label: "Too many first serves miss", lower: { key: "firstServeSpeed", by: -2 } },
    ],
  },
  create: (context) => new StreetTennis(context),
});
