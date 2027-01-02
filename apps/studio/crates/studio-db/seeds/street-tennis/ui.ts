// What is on screen: the scoreboard, the call banner, the timing meter and
// the keys that matter right now.

import type { HudItem, HudModel } from "@motion-sdk/game";

import { PLAYERS, TUNING } from "./config";
import { pointLabel, type Score } from "./rules";

export type Tone = "neutral" | "good" | "warn" | "bad" | "accent";

export interface Call {
  text: string;
  sub?: string;
  tone: Tone;
  /** Game time it disappears. */
  until: number;
}

export interface HudState {
  score: Score;
  difficulty: string;
  call: Call | null;
  now: number;
  /** -1 early to +1 late, 0 perfect; shown briefly after a swing. */
  timing: { error: number; label: string; tone: Tone; until: number } | null;
  /** Serve speed or rally length, bottom left. */
  note: string | null;
  phase: "intro" | "ready" | "toss" | "rally" | "point" | "over";
  /** Shots so far in this point. */
  rally: number;
  yourServe: boolean;
  touch: boolean;
}

export function buildHud(s: HudState): HudModel {
  const { score } = s;
  const items: HudItem[] = [
    {
      kind: "score",
      id: "score",
      anchor: "top-left",
      columns: ["GAMES", "PTS"],
      rows: (["near", "far"] as const).map((side) => ({
        name: PLAYERS[side].name,
        color: PLAYERS[side].color,
        serving: score.server === side && !score.winner,
        cells: [String(score.games[side]), pointLabel(score, side)],
      })),
      note: `First to ${TUNING.gamesToWin} games / ${s.difficulty}`,
    },
  ];
  if (s.call && s.now < s.call.until) {
    items.push({ kind: "banner", id: "call", anchor: "top", text: s.call.text, sub: s.call.sub, tone: s.call.tone });
  }
  if (s.timing && s.now < s.timing.until) {
    items.push({
      kind: "meter",
      id: "timing",
      // Bottom centre is your player; on touch screens the corners hold the controls.
      anchor: s.touch ? "bottom" : "bottom-right",
      label: s.timing.label,
      value: Math.min(1, Math.max(0, 0.5 + s.timing.error * 2.2)),
      zones: [
        [0.4, 0.6, "good"],
        [0.28, 0.4, "warn"],
        [0.6, 0.72, "warn"],
      ],
      tone: s.timing.tone,
    });
  }
  if (s.note) items.push({ kind: "text", id: "note", anchor: "bottom-right", text: s.note });
  if (s.phase === "over") {
    items.push({ kind: "button", id: "again", anchor: "center", label: "Play again", action: "flat" });
  } else if (!s.touch && !(s.phase === "rally" && s.rally >= 2)) {
    // Once the return is in play the keys would only hide your player's feet.
    const serving = s.yourServe && (s.phase === "ready" || s.phase === "toss");
    items.push({
      kind: "keys",
      id: "keys",
      anchor: "bottom-left",
      keys: serving
        ? s.phase === "ready"
          ? [["J", "Toss"], ["A D", "Move"]]
          : [["J", "Flat"], ["K", "Kick"], ["L", "Slice"], ["A D", "Aim"]]
        : [["WASD", "Move"], ["J", "Flat"], ["K", "Topspin"], ["L", "Slice"], ["I", "Lob"]],
    });
  }
  return items;
}
