import type { ActionMap, CameraPose, ControlMode, Entity, GameEvent, HudModel, Inspect, InputSnapshot, PlayTestResult, ReplayFrame, Skill } from "@motion-sdk/game";
import type { ScriptFile } from "./scripts";

export interface GameProject {
  scripts: ScriptFile[];
  main: string;
  entities: Entity[];
}

export interface GameInfo {
  title: string;
  actions: ActionMap;
  options: Record<string, { label: string; values: string[]; default: string }>;
  nodes: string[];
}

export type ToWorker =
  | { type: "load"; project: GameProject; options: Record<string, string>; control: ControlMode; seed: number; touch: boolean }
  | { type: "frame"; dt: number; input: InputSnapshot }
  | { type: "control"; control: ControlMode }
  | { type: "options"; options: Record<string, string> }
  | { type: "restart" }
  | { type: "playtest"; project: GameProject; options: Record<string, string> }
  /** Replay runs and return the poses at the given times of each. */
  | { type: "replay"; project: GameProject; options: Record<string, string>; shots: ReplayShot[] };

export interface ReplayShot {
  skill: Skill;
  seed: number;
  /** Seconds from the start of the run. */
  times: number[];
}

export interface FrameMessage {
  type: "frame";
  pose: Float32Array;
  camera: CameraPose;
  hud: HudModel;
  events: GameEvent[];
  inspect: Inspect;
  input: InputSnapshot;
  time: number;
  /** Milliseconds the simulation took for this frame. */
  ms: number;
}

export type FromWorker =
  | { type: "ready"; info: GameInfo }
  | FrameMessage
  | { type: "error"; message: string }
  | { type: "progress"; label: string; done: number; total: number }
  | { type: "playtest"; result: PlayTestResult }
  | { type: "replay"; shots: ReplayFrame[][] };
