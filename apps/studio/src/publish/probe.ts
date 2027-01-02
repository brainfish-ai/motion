// What Publish asks the play worker: the game's title and controls, how long a
// frame of simulation takes, and a play-test. Project code only runs there.

import { emptySnapshot, type PlayTestResult } from "@motion-sdk/game";
import type { SceneDocument } from "../engine/types";
import type { FromWorker, GameInfo, GameProject, ToWorker } from "../play/protocol";
import { createWorker, gameProject } from "../play/runtime";
import { usePlay } from "../play/store";
import { useStudio } from "../store/studio";
import { median } from "./estimate";

/** A worker that says nothing for this long is stuck. */
const SILENCE_MS = 60_000;
/** Four seconds of play at 60 frames a second. */
const FRAMES = 240;

function session(signal: AbortSignal, onProgress: (label: string, done: number, total: number) => void = () => {}) {
  const worker = createWorker();
  let settle: ((data: FromWorker | Error) => void) | null = null;
  let timer = 0;
  const arm = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => settle?.(new Error("The game stopped responding.")), SILENCE_MS);
  };
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    arm();
    if (data.type === "progress") return onProgress(data.label, data.done, data.total);
    settle?.(data.type === "error" ? new Error(data.message) : data);
  };
  worker.onerror = (event) => settle?.(new Error(event.message || "The game worker failed to start."));
  const close = () => {
    clearTimeout(timer);
    worker.terminate();
    settle?.(new Error("cancelled"));
  };
  signal.addEventListener("abort", close, { once: true });
  const ask = <T extends FromWorker["type"]>(message: ToWorker, type: T) =>
    new Promise<Extract<FromWorker, { type: T }>>((resolve, reject) => {
      if (signal.aborted) return reject(new Error("cancelled"));
      settle = (data) => {
        settle = null;
        clearTimeout(timer);
        if (data instanceof Error) reject(data);
        else if (data.type === type) resolve(data as Extract<FromWorker, { type: T }>);
        else reject(new Error(`unexpected ${data.type} from the game`));
      };
      arm();
      worker.postMessage(message);
    });
  return { ask, close };
}

export interface GameProbe {
  info: GameInfo;
  /** Median milliseconds of simulation per frame on this machine. */
  simMs: number;
}

export async function probeGame(project: GameProject, signal: AbortSignal): Promise<GameProbe> {
  const { ask, close } = session(signal);
  try {
    const { info } = await ask(
      { type: "load", project, options: usePlay.getState().options, control: "agent", seed: 1, touch: true },
      "ready",
    );
    const times: number[] = [];
    for (let i = 0; i < FRAMES; i++) times.push((await ask({ type: "frame", dt: 1 / 60, input: emptySnapshot() }, "frame")).ms);
    return { info, simMs: median(times) };
  } finally {
    close();
  }
}

const keyOf = (project: GameProject, options: Record<string, string>) => JSON.stringify([project, options]);

let tested: { key: string; result: PlayTestResult } | null = null;
let pending: string | null = null;

// A play-test run from Play mode counts here too, as long as nothing it read has changed since.
usePlay.subscribe((next, previous) => {
  if (next.playtest.running && !previous.playtest.running) {
    const doc = useStudio.getState().snapshot?.document;
    pending = doc ? keyOf(gameProject(doc), next.options) : null;
  }
  if (next.playtest.result && next.playtest.result !== previous.playtest.result && pending) {
    tested = { key: pending, result: next.playtest.result };
    pending = null;
  }
});

export const freshPlayTest = (doc: SceneDocument): PlayTestResult | null =>
  tested && tested.key === keyOf(gameProject(doc), usePlay.getState().options) ? tested.result : null;

export async function runPlayTest(doc: SceneDocument, signal: AbortSignal, onProgress: (label: string, done: number, total: number) => void): Promise<PlayTestResult> {
  const project = gameProject(doc);
  const options = usePlay.getState().options;
  const { ask, close } = session(signal, onProgress);
  try {
    const { result } = await ask({ type: "playtest", project, options }, "playtest");
    tested = { key: keyOf(project, options), result };
    return result;
  } finally {
    close();
  }
}
