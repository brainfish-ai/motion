/**
 * Run a game in a page: a Motion SDK player, live physics, input, HUD and
 * sound. Studio's Play mode does the same with the game in a worker.
 */
import { createPlayer, type Player } from "@motion-sdk/core";
import { loadPhysics, type WasmSource } from "@motion-sdk/core/physics";

import { fitFov } from "./camera.ts";
import { createHud, createInput, createSfx, createTouchControls } from "./dom.ts";
import { GameSession, overrideRecords, type Entity, type FrameOutput, type GameDefinition } from "./game.ts";
import type { ControlMode } from "./input.ts";

export interface RunOptions {
  canvas: HTMLCanvasElement;
  /** A positioned element over the canvas for the HUD and touch controls. */
  overlay: HTMLElement;
  definition: GameDefinition;
  /** The scene the game's nodes live in. */
  scene: object | string;
  control?: ControlMode;
  options?: Record<string, string>;
  seed?: number;
  physics?: WasmSource;
  /** The scene as the game reads it (see {@link Entity}). */
  entities?: readonly Entity[];
  /** Show on-screen controls. Default: on coarse pointers. */
  touch?: boolean;
  onFrame?: (output: FrameOutput, player: Player) => void;
  onError?: (message: string) => void;
}

export interface RunningGame {
  readonly session: GameSession;
  readonly player: Player;
  pause(): void;
  resume(): void;
  restart(): void;
  destroy(): void;
}

export async function runGame(o: RunOptions): Promise<RunningGame> {
  const physics = await loadPhysics(o.physics);
  const touch = o.touch ?? matchMedia("(pointer: coarse)").matches;
  const session = new GameSession(o.definition, { physics, control: o.control, options: o.options, seed: o.seed, touch, entities: o.entities });
  const input = createInput(o.definition.actions);
  const hud = createHud(o.overlay, (action) => {
    input.press(action);
    input.release(action);
  });
  const sfx = createSfx();
  const unlock = () => sfx.unlock();
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  const removeTouch = touch ? createTouchControls(o.overlay, o.definition.actions, input) : undefined;

  const ids = session.pose.ids;
  let indices: number[] = [];
  const records = new Float32Array(ids.length * 10);
  const player = await createPlayer(o.canvas, typeof o.scene === "string" ? o.scene : JSON.stringify(o.scene), {
    trackScroll: false,
    audio: false,
    onError: o.onError,
    onFrame: (dt, p) => {
      if (indices.length === 0) indices = ids.map((id) => p.nodeIndex(id));
      const out = session.advance(dt, input.snapshot());
      p.setTransforms(records, overrideRecords(out.pose.data, indices, records));
      const aspect = o.canvas.clientWidth / Math.max(1, o.canvas.clientHeight);
      p.setCamera(out.camera.position, out.camera.target, fitFov(out.camera.fov, aspect));
      hud.render(out.hud);
      for (const e of out.events) sfx.play(e);
      o.onFrame?.(out, p);
    },
  });

  const onHide = () => {
    if (document.hidden) input.clear();
  };
  document.addEventListener("visibilitychange", onHide);

  return {
    session,
    player,
    pause: () => {
      session.paused = true;
      input.clear();
    },
    resume: () => {
      session.paused = false;
    },
    restart: () => {
      session.restart();
      session.paused = false;
    },
    destroy() {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      removeTouch?.();
      hud.dispose();
      input.dispose();
      sfx.dispose();
      session.dispose();
      player.destroy();
    },
  };
}
