// What is on screen: the castle's name, crowns and stones left, the two aiming
// meters and the banner that says how it went.

import type { HudItem, HudModel } from "@motion-sdk/game";

export interface SiegeHud {
  phase: "intro" | "aim" | "throw" | "flight" | "won" | "lost";
  /** Seconds in this phase. */
  since: number;
  level: number;
  levels: number;
  name: string;
  crowns: number;
  crownsTotal: number;
  stones: number;
  stonesTotal: number;
  angle: number;
  power: number;
  callout: { text: string; sub?: string } | null;
  touch: boolean;
}

const pips = (left: number, total: number) => "●".repeat(Math.max(0, left)) + "○".repeat(Math.max(0, total - left));

export function siegeHud(s: SiegeHud): HudModel {
  const items: HudItem[] = [
    {
      kind: "score",
      id: "tally",
      anchor: "top-left",
      columns: ["LEFT"],
      rows: [
        { name: "Crowns", color: "#ffc53d", cells: [pips(s.crowns, s.crownsTotal)] },
        { name: "Stones", color: "#b9bfcc", cells: [pips(s.stones, s.stonesTotal)] },
      ],
      note: `Level ${s.level} of ${s.levels}`,
    },
  ];
  if (s.phase === "intro") {
    items.push({
      kind: "banner",
      id: "call",
      anchor: "top",
      // The castle's own name without its "Level 2:" prefix, which would fill the screen.
      text: s.name.replace(/^Level \d+:\s*/, ""),
      sub: `Level ${s.level}. Knock down every golden crown with ${s.stonesTotal} stone${s.stonesTotal === 1 ? "" : "s"}.`,
      tone: "neutral",
    });
  } else if (s.phase === "won") {
    const last = s.level >= s.levels;
    items.push({
      kind: "banner",
      id: "call",
      anchor: "top",
      text: last ? "The siege is won" : "Castle falls!",
      sub: s.stones === 0 ? "With the very last stone" : `${s.stones} stone${s.stones === 1 ? "" : "s"} to spare`,
      tone: "good",
    });
    if (s.since > 0.8) items.push({ kind: "button", id: "next", anchor: "center", label: last ? "Play again" : "Next level", action: "fire" });
  } else if (s.phase === "lost") {
    items.push({
      kind: "banner",
      id: "call",
      anchor: "top",
      text: "Out of stones",
      sub: `${s.crowns} crown${s.crowns === 1 ? "" : "s"} still standing`,
      tone: "bad",
    });
    if (s.since > 0.8) items.push({ kind: "button", id: "next", anchor: "center", label: "Try again", action: "fire" });
  } else if (s.callout) {
    items.push({ kind: "banner", id: "call", anchor: "top", text: s.callout.text, sub: s.callout.sub, tone: "warn" });
  }
  if (s.phase === "aim" || s.phase === "throw") {
    items.push({ kind: "meter", id: "power", anchor: "bottom", label: `Power ${Math.round(s.power * 100)}%   /   Angle ${Math.round(s.angle)}°`, value: s.power, tone: "warn" });
    // The keys are for the first shot; after that they would only cover the field.
    if (!s.touch && s.stones === s.stonesTotal) {
      items.push({
        kind: "keys",
        id: "keys",
        anchor: "top-right",
        keys: [["W S", "Angle"], ["A D", "Power"], ["Space", "Fire"], ["R", "Restart"]],
      });
    }
  }
  return items;
}
