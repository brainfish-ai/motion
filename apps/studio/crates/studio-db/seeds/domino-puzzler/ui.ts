// What is on screen: the level card, the spares left, the prompt for what to do
// next and the verdict.

import type { HudItem, HudModel } from "@motion-sdk/game";

export interface HudState {
  level: number;
  levels: number;
  name: string;
  spares: number;
  tries: number;
  phase: "place" | "chain" | "won" | "lost" | "done";
  /** Seconds since the level was laid out. */
  age: number;
  touch: boolean;
  /** What the cursor is on, which decides the prompt. */
  cursor: "spare" | "piece" | "lifted" | "empty";
  /** A short notice that replaces the prompt. */
  notice: string | null;
  verdict: string;
  solved: number;
}

// Short enough to sit between the level card and the corner button.
function prompt(s: HudState): string {
  const place = s.touch ? "Place" : "Space";
  if (s.cursor === "piece") return `${place} picks this domino up`;
  if (s.cursor === "lifted") return `Line it up, then ${place}`;
  if (s.cursor === "empty") return "No spares left. Tip it!";
  return "Fill the gaps in the chalk line";
}

export function buildHud(s: HudState): HudModel {
  const items: HudItem[] = [
    {
      kind: "score",
      id: "score",
      anchor: "top-left",
      columns: ["SPARES", "TRY"],
      rows: [{ name: s.name, color: "#e8a93c", cells: [String(s.spares), String(Math.max(1, s.tries))] }],
      note: `Level ${s.level} of ${s.levels}`,
    },
  ];
  if (s.phase === "place") {
    if (s.age < 3.5) {
      items.push({ kind: "banner", id: "intro", anchor: "top", text: s.name, sub: "Mend the run, then tip the red domino", tone: "accent" });
    } else items.push({ kind: "text", id: "prompt", anchor: "top", text: s.notice ?? prompt(s), tone: s.notice ? "warn" : "neutral" });
    items.push({ kind: "button", id: "tip", anchor: "bottom-right", label: "Tip it!", action: "tip" });
    items.push({ kind: "button", id: "retry", anchor: "top-right", label: "Start over", action: "retry" });
    if (!s.touch) {
      items.push({
        kind: "keys",
        id: "keys",
        anchor: "bottom-left",
        keys: [
          ["WASD", "Move"],
          ["Q E", "Turn"],
          ["Space", "Set"],
          ["X", "Undo"],
          ["Enter", "Tip"],
        ],
      });
    }
  } else if (s.phase === "won") {
    const last = s.level === s.levels;
    items.push({ kind: "banner", id: "verdict", anchor: "top", text: "Solved!", sub: s.verdict, tone: "good" });
    items.push({ kind: "button", id: "next", anchor: "bottom-right", label: last ? "Play from level 1" : "Next level", action: "tip" });
    items.push({ kind: "button", id: "replay", anchor: "top-right", label: "Replay level", action: "retry" });
  } else if (s.phase === "lost") {
    items.push({ kind: "banner", id: "verdict", anchor: "top", text: "The run stopped", sub: s.verdict, tone: "bad" });
    items.push({ kind: "button", id: "again", anchor: "bottom-right", label: "Try again", action: "retry" });
  } else if (s.phase === "done") {
    items.push({ kind: "banner", id: "verdict", anchor: "top", text: `${s.solved} of ${s.levels} runs solved`, sub: s.verdict, tone: "good" });
  }
  return items;
}
