// The page a Studio game is built into (scripts/build-game.mjs): the project's
// compiled scene and its own scripts, with no editor around them.

import type { ControlMode } from "@motion-sdk/game";
import { runGame } from "@motion-sdk/game/runtime";

import definition from "virtual:game";
import scene, { title } from "virtual:game-scene";

import "./style.css";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = byId<HTMLCanvasElement>("stage");
const overlay = byId("overlay");
const bar = byId("bar");
const status = byId("status");

/** One row of mutually exclusive choices. */
function choices<T extends string>(label: string, values: [T, string][], current: T, pick: (value: T) => void): void {
  const group = document.createElement("div");
  group.className = "choices";
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", label);
  for (const [value, text] of values) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", String(value === current));
    button.addEventListener("click", () => {
      for (const other of group.children) other.setAttribute("aria-checked", String(other === button));
      button.blur();
      pick(value);
    });
    group.append(button);
  }
  bar.append(group);
}

async function main(): Promise<void> {
  document.title = title;
  const game = await runGame({
    canvas,
    overlay,
    definition,
    scene,
    seed: Date.now() % 100_000,
    onError: (message) => {
      status.textContent = message;
    },
  });
  status.remove();

  for (const [key, option] of Object.entries(definition.options ?? {})) {
    const values = option.values.map((v): [string, string] => [v, v[0].toUpperCase() + v.slice(1)]);
    choices(option.label, values, option.default, (value) => game.session.setOptions({ [key]: value }));
  }
  choices<ControlMode>(
    "Who plays",
    [
      ["you", "You"],
      ["agent", "Watch"],
    ],
    "you",
    (control) => {
      game.session.control = control;
    },
  );
  const restart = document.createElement("button");
  restart.type = "button";
  restart.textContent = "Restart";
  restart.addEventListener("click", () => {
    restart.blur();
    game.restart();
  });
  bar.append(restart);
  if (game.player.backend !== "webgpu") {
    const note = document.createElement("span");
    note.textContent = "WebGL 2 fallback";
    bar.append(note);
  }
}

main().catch((error: unknown) => {
  status.textContent = `The game could not start: ${error instanceof Error ? error.message : String(error)}`;
});
