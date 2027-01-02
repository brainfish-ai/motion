// What the Play workspace shows. The runtime writes the live numbers a few times
// a second, so panels never re-render at frame rate.

import type { ControlMode, InputSnapshot, Inspect } from "@motion-sdk/game";
import { create } from "zustand";
import type { PlayTestResult } from "./playtest";
import type { GameInfo } from "./protocol";

export interface LogEntry {
  id: number;
  time: number;
  type: string;
  detail: string;
}

export interface PlayTest {
  running: boolean;
  label: string;
  done: number;
  total: number;
  result: PlayTestResult | null;
  error: string | null;
}

export interface PlayState {
  control: ControlMode;
  options: Record<string, string>;
  paused: boolean;
  status: "loading" | "running" | "error";
  error: string | null;
  info: GameInfo | null;
  backend: "webgpu" | "webgl2" | null;
  fps: number;
  /** Milliseconds of simulation per frame. */
  simMs: number;
  /** Simulated seconds. */
  time: number;
  input: InputSnapshot | null;
  inspect: Inspect;
  log: LogEntry[];
  playtest: PlayTest;
}

export const idlePlayTest: PlayTest = { running: false, label: "", done: 0, total: 0, result: null, error: null };

export const usePlay = create<PlayState>(() => ({
  control: "you",
  options: {},
  paused: false,
  status: "loading",
  error: null,
  info: null,
  backend: null,
  fps: 0,
  simMs: 0,
  time: 0,
  input: null,
  inspect: {},
  log: [],
  playtest: idlePlayTest,
}));
