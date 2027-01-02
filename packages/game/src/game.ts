import type { Physics } from "@motion-sdk/core/physics";

import type { CameraPose } from "./camera.ts";
import type { HudModel } from "./hud.ts";
import { blend, emptySnapshot, VirtualInput, type ActionMap, type ControlMode, type InputSnapshot, type StepInput } from "./input.ts";
import { FixedLoop } from "./loop.ts";
import type { Vec3 } from "./math.ts";

/** Floats per node in a {@link Pose}: position, rotation (degrees), scale. */
export const POSE_STRIDE = 9;

/** Local transforms for the nodes a game drives, written in place each frame. */
export class Pose {
  readonly ids: readonly string[];
  readonly data: Float32Array;
  readonly #index: Map<string, number>;

  constructor(ids: readonly string[], data = new Float32Array(ids.length * POSE_STRIDE)) {
    this.ids = ids;
    this.data = data;
    this.#index = new Map(ids.map((id, i) => [id, i]));
    if (this.#index.size !== ids.length) throw new Error("game node ids must be unique");
    for (let i = 0; i < ids.length; i++) data.set([0, 0, 0, 0, 0, 0, 1, 1, 1], i * POSE_STRIDE);
  }

  /** `scale` 0 hides a node. */
  set(id: string, position: Vec3, rotation: Vec3 = [0, 0, 0], scale: Vec3 | number = 1): void {
    const i = this.#index.get(id);
    if (i === undefined) throw new Error(`"${id}" is not in the game's node list`);
    const o = i * POSE_STRIDE;
    const d = this.data;
    d[o] = position[0];
    d[o + 1] = position[1];
    d[o + 2] = position[2];
    d[o + 3] = rotation[0];
    d[o + 4] = rotation[1];
    d[o + 5] = rotation[2];
    const s = typeof scale === "number" ? ([scale, scale, scale] as const) : scale;
    d[o + 6] = s[0];
    d[o + 7] = s[1];
    d[o + 8] = s[2];
  }

  get(id: string): { position: Vec3; rotation: Vec3; scale: Vec3 } | undefined {
    const i = this.#index.get(id);
    if (i === undefined) return undefined;
    const d = this.data.subarray(i * POSE_STRIDE, (i + 1) * POSE_STRIDE);
    return { position: [d[0]!, d[1]!, d[2]!], rotation: [d[3]!, d[4]!, d[5]!], scale: [d[6]!, d[7]!, d[8]!] };
  }
}

/**
 * Pose into `Player.setTransforms` records (`[node, position, rotation, scale]`).
 * `indices[i]` is the node index of `pose.ids[i]`; missing nodes (-1) are
 * skipped. Returns how many records were written.
 */
export function overrideRecords(data: Float32Array, indices: readonly number[], out: Float32Array): number {
  let n = 0;
  for (let i = 0; i < indices.length; i++) {
    const node = indices[i]!;
    if (node < 0) continue;
    const o = n++ * (POSE_STRIDE + 1);
    out[o] = node;
    out.set(data.subarray(i * POSE_STRIDE, (i + 1) * POSE_STRIDE), o + 1);
  }
  return n;
}

export interface GameEvent {
  /** Game time in seconds. */
  time: number;
  type: string;
  detail?: string;
  /** 0 to 1, for sound and shake. */
  strength?: number;
  /** A highlight worth showing again, named: play-tests and trailers are cut from these. */
  moment?: string;
}

/** Live values a host shows in its physics and game panels. */
export type Inspect = Record<string, Record<string, string | number>>;

/** How well the agent plays when it is the one pressing the buttons. */
export type Skill = "beginner" | "intermediate" | "expert";
export const SKILLS: readonly Skill[] = ["beginner", "intermediate", "expert"];

export interface RigidBody {
  type: "static" | "kinematic" | "dynamic";
  mass?: number;
  friction?: number;
  restitution?: number;
}

export interface Collider {
  shape: "box" | "sphere" | "capsule" | "plane";
  /** Full extents in metres before the entity's scale; the mesh size when absent. */
  size?: Vec3;
}

/** One object of the project's scene, as the game sees it. */
export interface Entity {
  id: string;
  name: string;
  /** The id of the level group it sits in. */
  level: string | null;
  /** Set on a level group itself. */
  levelOrder?: number;
  /** World position in metres, rotation in degrees (XYZ) and scale. */
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** Full extents of the mesh before scale; `null` for groups, lights and cameras. */
  size: Vec3 | null;
  visible: boolean;
  rigidBody?: RigidBody;
  collider?: Collider;
  controller?: { type: string; params: Record<string, number> };
  script?: string;
}

/** The level groups of a scene, first level first. */
export const levelsOf = (entities: readonly Entity[]): Entity[] =>
  entities.filter((e) => e.levelOrder !== undefined).sort((a, b) => a.levelOrder! - b.levelOrder!);

export interface GameContext {
  physics: Physics;
  seed: number;
  /** Values of the definition's options, such as a difficulty. */
  options: Record<string, string>;
  /** The host shows on-screen controls. */
  touch: boolean;
  /** The skill `autopilot` should play at. */
  skill: Skill;
  /** The scene as edited: read bodies, places and tuning from here, not from constants. */
  entities: readonly Entity[];
}

/** How one game, match or level attempt ended. */
export interface RunResult {
  won: boolean;
  score: number;
  /** One short line, such as "Cleared with 2 stones left". */
  summary: string;
  /** Numbers a play-test averages, such as shots per rally. */
  stats?: Record<string, number>;
}

/** A change to one `key: number,` line in the project's config script. */
export interface Fix {
  key: string;
  by: number;
}

/** What a play-test expects, and what to try when the game misses it. */
export interface Goal {
  /** `winRate.beginner`, `winRate.intermediate`, `winRate.expert`, or a stat from {@link RunResult.stats}. */
  metric: string;
  min?: number;
  max?: number;
  /** Said when the goal is missed, such as "Beginners rarely win". */
  label: string;
  /** Tried when the value is below `min`. */
  raise?: Fix;
  /** Tried when the value is above `max`. */
  lower?: Fix;
}

export interface PlayTestSpec {
  /** Runs per skill. */
  runs: number;
  /** Simulated seconds before a run counts as lost. */
  maxSeconds: number;
  options?: Record<string, string>;
  /** Most important first. */
  goals: Goal[];
}

export interface GameInstance {
  /** One fixed step. */
  update(dt: number, input: StepInput): void;
  /** Write node poses and return the camera. `alpha` is the leftover step fraction. */
  render(alpha: number, pose: Pose): CameraPose;
  hud(): HudModel;
  drainEvents(): GameEvent[];
  inspect(): Inspect;
  /** Drive `input` like a player would. Called before every step in agent modes. */
  autopilot?(input: VirtualInput, dt: number): void;
  /** How the run ended, or `null` while it is still being played. */
  result?(): RunResult | null;
  setOptions?(options: Record<string, string>): void;
  dispose?(): void;
}

export interface GameOption {
  label: string;
  values: string[];
  default: string;
}

export interface GameDefinition {
  title: string;
  actions: ActionMap;
  /** Scene node ids the game moves. */
  nodes: readonly string[] | ((entities: readonly Entity[]) => readonly string[]);
  options?: Record<string, GameOption>;
  playtest?: PlayTestSpec;
  create(context: GameContext): GameInstance;
}

/** Identity helper so a game module is type checked where it is written. */
export const defineGame = (definition: GameDefinition): GameDefinition => definition;

export interface FrameOutput {
  /** The session's pose buffer (reused between frames). */
  pose: Pose;
  camera: CameraPose;
  hud: HudModel;
  events: GameEvent[];
  inspect: Inspect;
  time: number;
  /** Fixed steps run this frame. */
  steps: number;
  /** The input the last step saw. */
  input: InputSnapshot;
}

export interface SessionOptions {
  physics: Physics;
  seed?: number;
  /** The host shows on-screen controls, so word hints for them. */
  touch?: boolean;
  options?: Record<string, string>;
  control?: ControlMode;
  step?: number;
  skill?: Skill;
  entities?: readonly Entity[];
}

/** One running game: the fixed loop, input blending and the instance. */
export class GameSession {
  readonly definition: GameDefinition;
  readonly pose: Pose;
  control: ControlMode;
  readonly loop: FixedLoop;
  #instance: GameInstance;
  #options: Record<string, string>;
  readonly #physics: Physics;
  readonly #seed: number;
  readonly #touch: boolean;
  readonly #skill: Skill;
  readonly #entities: readonly Entity[];
  readonly #you = new VirtualInput();
  readonly #agent = new VirtualInput();
  #events: GameEvent[] = [];
  #seen: InputSnapshot = emptySnapshot();

  constructor(definition: GameDefinition, o: SessionOptions) {
    this.definition = definition;
    this.#physics = o.physics;
    this.#seed = o.seed ?? 1;
    this.#touch = o.touch ?? false;
    this.#skill = o.skill ?? "expert";
    this.#entities = o.entities ?? [];
    this.#options = { ...defaults(definition), ...o.options };
    this.control = o.control ?? "you";
    this.loop = new FixedLoop(o.step);
    this.pose = new Pose(typeof definition.nodes === "function" ? definition.nodes(this.#entities) : definition.nodes);
    this.#instance = this.#create();
  }

  get paused(): boolean {
    return this.loop.paused;
  }
  set paused(value: boolean) {
    this.loop.paused = value;
  }

  get options(): Record<string, string> {
    return { ...this.#options };
  }

  setOptions(options: Record<string, string>): void {
    this.#options = { ...this.#options, ...options };
    this.#instance.setOptions?.(this.#options);
  }

  restart(): void {
    this.#instance.dispose?.();
    this.loop.reset();
    this.#you.clear();
    this.#agent.clear();
    this.#events = [];
    this.#instance = this.#create();
  }

  /** Advance by a frame of `dt` seconds with the host's input since the last call. */
  advance(dt: number, snapshot: InputSnapshot = emptySnapshot()): FrameOutput {
    this.#you.merge(snapshot);
    const before = this.loop.ticks;
    const alpha = this.loop.advance(dt, (step) => {
      if (this.control !== "you") this.#instance.autopilot?.(this.#agent, step);
      const input = blend(this.control, this.definition.actions, this.#you, this.#agent);
      this.#seen = capture(this.definition.actions, input);
      this.#instance.update(step, input);
      this.#you.endStep();
      this.#agent.endStep();
      this.#events.push(...this.#instance.drainEvents());
    });
    const camera = this.#instance.render(alpha, this.pose);
    const events = this.#events;
    this.#events = [];
    return {
      pose: this.pose,
      camera,
      hud: this.#instance.hud(),
      events,
      inspect: this.#instance.inspect(),
      time: this.loop.time,
      steps: this.loop.ticks - before,
      input: this.#seen,
    };
  }

  dispose(): void {
    this.#instance.dispose?.();
  }

  #create(): GameInstance {
    return this.definition.create({
      physics: this.#physics,
      seed: this.#seed,
      options: { ...this.#options },
      touch: this.#touch,
      skill: this.#skill,
      entities: this.#entities,
    });
  }

  /** How the current run ended, or `null` while it is being played. */
  result(): RunResult | null {
    return this.#instance.result?.() ?? null;
  }
}

function defaults(definition: GameDefinition): Record<string, string> {
  return Object.fromEntries(Object.entries(definition.options ?? {}).map(([k, v]) => [k, v.default]));
}

function capture(actions: ActionMap, input: StepInput): InputSnapshot {
  const names = Object.keys(actions.buttons);
  return {
    held: names.filter((a) => input.down(a)),
    pressed: names.filter((a) => input.pressed(a)),
    released: names.filter((a) => input.released(a)),
    axes: Object.fromEntries(Object.keys(actions.axes).map((a) => [a, input.axis(a)])),
  };
}
