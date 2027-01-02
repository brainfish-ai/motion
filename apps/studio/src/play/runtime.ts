// Runs a project's game in the viewport: the engine draws the project's scene
// here, the game's logic and physics run in a worker.

import { createPlayer, type Player } from "@motion-sdk/core";
import { fitFov, overrideRecords, type ControlMode } from "@motion-sdk/game";
import { createHud, createInput, createSfx, createTouchControls, type Hud, type InputCollector } from "@motion-sdk/game/dom";
import type { SceneDocument } from "../engine/types";
import { entitiesOf } from "./entities";
import { compileScene } from "../viewport3d/compile";
import { loadAsset } from "../viewport3d/load";
import { prepareTextures } from "../viewport3d/textures";
import type { FrameMessage, FromWorker, GameProject, ToWorker } from "./protocol";
import { usePlay, type LogEntry } from "./store";

/** A script that has not answered for this long is stuck. */
const STUCK_MS = 4000;
const STUCK_FRAMES = 3;
const PANEL_MS = 120;
const LOG_SIZE = 60;

export function gameProject(doc: SceneDocument): GameProject {
  return { scripts: doc.scripts.map(({ name, source }) => ({ name, source })), main: doc.main_script, entities: entitiesOf(doc) };
}

export const createWorker = () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "play" });

export interface GameRuntime {
  setControl(control: ControlMode): void;
  setOptions(options: Record<string, string>): void;
  setPaused(paused: boolean): void;
  restart(): void;
  destroy(): void;
}

export function startGame(canvas: HTMLCanvasElement, overlay: HTMLElement, doc: SceneDocument): GameRuntime {
  let worker: Worker | null = null;
  let player: Player | null = null;
  let input: InputCollector | null = null;
  let hud: Hud | null = null;
  let removeTouch: (() => void) | undefined;
  let destroyed = false;
  const touch = matchMedia("(pointer: coarse)").matches;
  let indices: number[] = [];
  let records = new Float32Array(0);
  let sentAt: number | null = null;
  let waited = 0;
  let owed = 0;
  let frames = 0;
  let since = performance.now();
  let flushed = 0;
  let logId = 0;
  let latest: FrameMessage | null = null;
  const pending: LogEntry[] = [];
  const sfx = createSfx();
  const unlock = () => sfx.unlock();
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);

  const send = (message: ToWorker) => worker?.postMessage(message);
  const fail = (error: string) => {
    usePlay.setState({ status: "error", error });
    input?.clear();
  };

  usePlay.setState({ status: "loading", error: null, info: null, log: [], inspect: {}, input: null, time: 0, fps: 0, paused: false });

  const apply = (frame: FrameMessage) => {
    const p = player!;
    p.setTransforms(records, overrideRecords(frame.pose, indices, records));
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    p.setCamera(frame.camera.position, frame.camera.target, fitFov(frame.camera.fov, aspect));
    hud?.render(frame.hud);
    for (const event of frame.events) {
      sfx.play(event);
      pending.push({ id: ++logId, time: event.time, type: event.type, detail: event.detail ?? "" });
    }
    latest = frame;
  };

  const publish = (now: number) => {
    if (now - flushed < PANEL_MS || !latest) return;
    flushed = now;
    const elapsed = (now - since) / 1000;
    const fps = elapsed >= 0.5 ? Math.round(frames / elapsed) : usePlay.getState().fps;
    if (elapsed >= 0.5) {
      frames = 0;
      since = now;
    }
    const log = pending.length ? [...pending.splice(0).reverse(), ...usePlay.getState().log].slice(0, LOG_SIZE) : usePlay.getState().log;
    usePlay.setState({ fps, simMs: latest.ms, time: latest.time, input: latest.input, inspect: latest.inspect, log });
  };

  const frame = (dt: number) => {
    const now = performance.now();
    frames++;
    publish(now);
    const { status, paused } = usePlay.getState();
    if (status !== "running" || paused || !input) {
      owed = 0;
      return;
    }
    if (sentAt !== null) {
      // The worker is behind: keep the time it missed, and notice if it never answers.
      owed = Math.min(0.1, owed + dt);
      // A slow picture alone can put seconds between frames while the answer sits in the queue.
      if (++waited >= STUCK_FRAMES && now - sentAt > STUCK_MS) {
        worker?.terminate();
        worker = null;
        fail("The game script stopped responding. Check for a loop that never ends, then restart.");
      }
      return;
    }
    sentAt = now;
    waited = 0;
    send({ type: "frame", dt: Math.min(0.1, dt + owed), input: input.snapshot() });
    owed = 0;
  };

  const listen = (message: FromWorker) => {
    if (destroyed) return;
    if (message.type === "frame") {
      sentAt = null;
      apply(message);
    } else if (message.type === "error") {
      fail(message.message);
    } else if (message.type === "ready") {
      const { info } = message;
      indices = info.nodes.map((id) => player!.nodeIndex(id));
      records = new Float32Array(info.nodes.length * 10);
      input?.dispose();
      input = createInput(info.actions, { active: () => usePlay.getState().status === "running" && !usePlay.getState().paused });
      removeTouch?.();
      removeTouch = touch ? createTouchControls(overlay, info.actions, input) : undefined;
      const defaults = Object.fromEntries(Object.entries(info.options).map(([k, v]) => [k, v.default]));
      const chosen = usePlay.getState().options;
      usePlay.setState({ info, status: "running", options: { ...defaults, ...chosen } });
    }
  };

  const load = () => {
    worker?.terminate();
    worker = createWorker();
    worker.onmessage = (event: MessageEvent<FromWorker>) => listen(event.data);
    worker.onerror = (event) => fail(event.message || "The game worker failed to start.");
    sentAt = null;
    const { options, control } = usePlay.getState();
    send({ type: "load", project: gameProject(doc), options, control, seed: 1, touch });
  };

  void (async () => {
    try {
      const library = await prepareTextures(doc, loadAsset);
      if (destroyed) return;
      const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
      const scene = compileScene(doc, { aspect, outputAspect: aspect, library });
      const made = await createPlayer(canvas, JSON.stringify(scene), {
        trackScroll: false,
        audio: false,
        onError: (error) => fail(String(error)),
        onFrame: frame,
      });
      if (destroyed) return made.destroy();
      player = made;
      hud = createHud(overlay, (action) => {
        input?.press(action);
        input?.release(action);
      });
      usePlay.setState({ backend: made.backend });
      load();
    } catch (error) {
      if (!destroyed) fail(error instanceof Error ? error.message : String(error));
    }
  })();

  return {
    setControl(control) {
      usePlay.setState({ control });
      send({ type: "control", control });
    },
    setOptions(options) {
      usePlay.setState({ options: { ...usePlay.getState().options, ...options } });
      send({ type: "options", options });
    },
    setPaused(paused) {
      input?.clear();
      usePlay.setState({ paused });
    },
    restart() {
      if (!player) return;
      usePlay.setState({ log: [], paused: false });
      pending.length = 0;
      if (!worker || usePlay.getState().status === "error") {
        usePlay.setState({ status: "loading", error: null });
        load();
        return;
      }
      usePlay.setState({ status: "running" });
      send({ type: "restart" });
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      removeTouch?.();
      input?.dispose();
      hud?.dispose();
      sfx.dispose();
      worker?.terminate();
      player?.destroy();
    },
  };
}
