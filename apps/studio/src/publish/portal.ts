// What the portal package says about a game, and its cover picture.

import type { ActionMap, AxisBinding, PlayTestResult } from "@motion-sdk/game";
import type { SceneDocument } from "../engine/types";
import { replayShots } from "../play/agent";
import { renderPosed } from "../play/posed";
import { gameProject } from "../play/runtime";
import type { Control } from "./build";

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: "Left arrow",
  ArrowRight: "Right arrow",
  ArrowUp: "Up arrow",
  ArrowDown: "Down arrow",
  ShiftLeft: "Shift",
  ShiftRight: "Right shift",
  ControlLeft: "Ctrl",
};

export const keyName = (code: string): string => KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, "");

const words = (name: string) => {
  const spaced = name.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/** An axis named after where its keys point reads better than its name in code. */
function axisName(name: string, axis: AxisBinding): string {
  const keys = [...(axis.negative ?? []), ...(axis.positive ?? [])];
  if (keys.includes("ArrowLeft") && keys.includes("ArrowRight")) return "Move left and right";
  if (keys.includes("ArrowUp") && keys.includes("ArrowDown")) return "Move forward and back";
  return words(name);
}

export function controlsOf(actions: ActionMap): Control[] {
  const axes = Object.entries(actions.axes).map(([name, axis]) => ({
    action: axisName(name, axis),
    keys: [...(axis.negative ?? []), ...(axis.positive ?? [])].map(keyName),
    ...(axis.touch && { touch: true }),
  }));
  const buttons = Object.values(actions.buttons).map((button) => ({ action: button.label, keys: (button.keys ?? []).map(keyName) }));
  return [...axes, ...buttons].map((c) => ({ ...c, keys: [...new Set(c.keys)] }));
}

export function describe(title: string, actions: ActionMap): string {
  const how = [
    // One key for each direction.
    ...Object.entries(actions.axes).map(([name, axis]) => [
      axisName(name, axis),
      [axis.negative?.[0], axis.positive?.[0]].filter((k) => k !== undefined).map(keyName).join(" and "),
    ]),
    ...Object.values(actions.buttons).map((button) => [button.label, (button.keys ?? []).slice(0, 2).map(keyName).join(" or ")]),
  ]
    .filter(([, keys]) => keys)
    .slice(0, 4)
    .map(([action, keys]) => `${action!.toLowerCase()} with ${keys}`);
  return how.length ? `${title}. Play in the browser: ${how.join(", ")}.` : `${title}. Play in the browser.`;
}

export const COVER = { width: 1280, height: 720 };

/** A still of the game being played: an eventful moment from the play-test when there is one. */
export async function renderCover(doc: SceneDocument, playTest: PlayTestResult | null): Promise<Uint8Array> {
  const moment = playTest?.before.moments.find((m) => m.skill === "expert") ?? playTest?.before.moments[0];
  const shot = moment ? { skill: moment.skill, seed: moment.seed, times: [moment.time] } : { skill: "expert" as const, seed: 11, times: [3] };
  const [frames] = await replayShots(gameProject(doc), [shot]);
  const [image] = await renderPosed(doc, frames!.slice(0, 1), COVER);
  if (!image) throw new Error("The cover image could not be rendered.");
  return Uint8Array.from(atob(image.slice(image.indexOf(",") + 1)), (c) => c.charCodeAt(0));
}
