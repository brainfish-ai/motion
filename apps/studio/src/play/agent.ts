// Play-testing runs in its own worker, so the live game keeps going.

import type { SceneDocument } from "../engine/types";
import type { FromWorker, ToWorker } from "./protocol";
import { createWorker, gameProject } from "./runtime";
import { idlePlayTest, usePlay } from "./store";

const POINTS = 30;
let worker: Worker | null = null;

export function startPlayTest(doc: SceneDocument): void {
  cancelPlayTest();
  worker = createWorker();
  const finish = (patch: Partial<typeof idlePlayTest>) => {
    worker?.terminate();
    worker = null;
    usePlay.setState({ playtest: { ...usePlay.getState().playtest, running: false, ...patch } });
  };
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if (data.type === "progress") {
      const { label, done, total } = data;
      usePlay.setState({ playtest: { ...usePlay.getState().playtest, label, done, total } });
    } else if (data.type === "playtest") finish({ result: data.result });
    else if (data.type === "error") finish({ error: data.message });
  };
  worker.onerror = (event) => finish({ error: event.message || "The play-test worker failed to start." });
  usePlay.setState({ playtest: { ...idlePlayTest, running: true, label: "Starting", total: POINTS } });
  const message: ToWorker = { type: "playtest", project: gameProject(doc), options: usePlay.getState().options, points: POINTS };
  worker.postMessage(message);
}

export function cancelPlayTest(): void {
  worker?.terminate();
  worker = null;
  usePlay.setState({ playtest: idlePlayTest });
}
