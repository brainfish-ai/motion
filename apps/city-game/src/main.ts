import { createPlayer, type Player } from "@motion-sdk/core";
import { Audio } from "./audio";
import { autopilot } from "./autopilot";
import { Game } from "./game";
import { Hud } from "./hud";
import { Input, type Sample } from "./input";
import { DT } from "./physics";
import { View } from "./render";
import { Rigs } from "./rigs";
import { ROUTES } from "./routes";
import { buildScene } from "./scene";

/** Exposed for Playwright and for scripted captures. */
declare global {
  interface Window {
    game: {
      ready: boolean;
      error?: string;
      frames: number;
      game?: Game;
      player?: Player;
      input?: Input;
      state(): ReturnType<Game["snapshot"]> | null;
      /** Capture mode: run `ticks` simulation ticks, resolve after the next rendered frame. */
      advance(ticks: number): Promise<void>;
      /** Drive the game from a script instead of the keyboard (input replay). */
      script(fn: ((tick: number) => Sample) | null): void;
      /** Play a scripted route from routes.ts (captures and demos). */
      play(route: string): void;
    };
  }
}

const params = new URLSearchParams(location.search);
const capture = params.has("capture");
const seed = Number(params.get("seed") ?? 2026);
const MAX_STEPS = 8;

let pending = 0;
let waiters: (() => void)[] = [];

window.game = {
  ready: false,
  frames: 0,
  state: () => window.game.game?.snapshot() ?? null,
  advance(ticks: number) {
    pending += ticks;
    return new Promise((res) => waiters.push(res));
  },
  script(fn) {
    if (window.game.input) window.game.input.script = fn ?? undefined;
  },
  play(route) {
    const { game, input } = window.game;
    if (game && input) input.script = autopilot(game, ROUTES[route]);
  },
};

async function main() {
  const game = new Game(seed);
  const scene = buildScene(game.city);
  const input = new Input();
  const hud = new Hud(game);
  const audio = capture ? null : new Audio();
  const title = document.getElementById("title")!;
  const dismiss = () => title.classList.add("gone");
  window.addEventListener("keydown", dismiss, { once: true });
  window.addEventListener("pointerdown", dismiss, { once: true });
  if (params.has("notitle") || capture) dismiss();
  const demo = params.get("demo");

  let acc = 0;
  let view: View | null = null;
  const backend = (params.get("backend") ?? "auto") as "auto" | "webgpu" | "webgl2";
  const player = await createPlayer(document.getElementById("view") as HTMLCanvasElement, scene, {
    backend,
    trackScroll: false,
    onError: (m) => console.warn(m),
    onFrame: (dt) => {
      if (!view) return;
      if (capture) {
        const resolve = waiters;
        waiters = [];
        for (; pending > 0; pending--) game.step(input.sample(game.tick));
        if (resolve.length) requestAnimationFrame(() => resolve.forEach((r) => r()));
      } else {
        acc = Math.min(acc + dt, MAX_STEPS * DT);
        while (acc >= DT) {
          game.step(input.sample(game.tick));
          acc -= DT;
        }
      }
      view.draw();
      audio?.update(game, game.events);
      hud.update(game.tick * DT);
      window.game.frames++;
    },
  });
  view = new View(new Rigs(player), game);
  Object.assign(window.game, { game, player, input, ready: true });
  if (demo && demo in ROUTES) window.game.play(demo);
  document.getElementById("status")!.textContent = `${player.adapter()} · seed ${seed}`;
}

main().catch((e) => {
  window.game.error = String(e);
  document.getElementById("status")!.textContent = `Could not start: ${e}`;
  console.error(e);
});
