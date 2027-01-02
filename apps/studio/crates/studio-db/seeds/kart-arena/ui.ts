// What is on screen during a race: standings, place, lap and clock, the speed
// and drift meters, big calls, and the results at the flag.

import type { HudItem, HudModel, Tone } from "@motion-sdk/game";

export interface Standing {
  name: string;
  color: string;
  you: boolean;
  lap: number;
  /** Seconds at the flag, or null while still racing. */
  finished: number | null;
}

export interface HudState {
  phase: "intro" | "countdown" | "racing" | "finished";
  track: string;
  rivals: string;
  rivalLevel: string;
  laps: number;
  lap: number;
  position: number;
  standings: Standing[];
  clock: number;
  lapClock: number;
  bestLap: number | null;
  /** km/h. */
  speed: number;
  /** 0 to 1 of the fastest a boost goes. */
  pace: number;
  boosting: boolean;
  /** Drift charge 0 to 1, or null when not drifting. */
  charge: number | null;
  /** Where the charge earns the first boost, 0 to 1. */
  ready: number;
  call: { text: string; sub?: string; tone: Tone; id: string } | null;
  showKeys: boolean;
  touch: boolean;
}

export function ordinal(n: number): string {
  return `${n}${["th", "st", "nd", "rd"][n > 3 ? 0 : n] ?? "th"}`;
}

export function raceTime(seconds: number): string {
  const tenths = Math.max(0, Math.floor(seconds * 10));
  const m = Math.floor(tenths / 600);
  const s = (tenths % 600) / 10;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
}

export function buildKartHud(s: HudState): HudModel {
  const items: HudItem[] = [];
  // On touch screens the stick and button own the bottom, and the kart sits between them.
  const speedAt = s.touch ? "top-right" : "bottom";
  // Two meters stacked in the middle would hide the back of the kart mid drift.
  const driftAt = s.touch ? "top-right" : "bottom-left";
  const rows = s.standings.map((r, i) => ({
    name: `${i + 1}  ${r.name}`,
    color: r.color,
    serving: r.you,
    cells: [r.finished !== null ? raceTime(r.finished) : s.phase === "finished" ? "racing" : `${r.lap}/${s.laps}`],
  }));

  // The flag screen keeps the middle clear for your kart.
  if (s.phase === "finished") {
    const won = s.position === 1;
    items.push({
      kind: "banner",
      id: "result",
      anchor: "top",
      text: won ? "You win!" : `${ordinal(s.position)} place`,
      sub: `${s.track}  /  ${raceTime(s.clock)}${s.bestLap === null ? "" : `  /  best lap ${raceTime(s.bestLap)}`}`,
      tone: won ? "good" : s.position === 2 ? "warn" : "neutral",
    });
    items.push({ kind: "score", id: "results", anchor: "top-left", columns: ["TIME"], rows, note: `${s.rivalLevel} rivals` });
    items.push({ kind: "button", id: "again", anchor: "bottom", label: "Race again", action: "drift" });
    return items;
  }

  items.push({ kind: "score", id: "standings", anchor: "top-left", columns: ["LAP"], rows, note: `${s.track}  /  ${s.rivalLevel}` });
  items.push({
    kind: "text",
    id: "clock",
    anchor: "top-right",
    text: `${raceTime(s.clock)}   lap ${raceTime(s.lapClock)}${s.bestLap === null ? "" : `   best ${raceTime(s.bestLap)}`}`,
  });

  if (s.phase === "intro") {
    items.push({ kind: "banner", id: "call", anchor: "top", text: "Kart Arena", sub: `${s.track}: ${s.laps} laps against ${s.rivals}`, tone: "warn" });
  } else if (s.call) {
    items.push({ kind: "banner", id: s.call.id, anchor: "top", text: s.call.text, sub: s.call.sub, tone: s.call.tone });
  }

  if (s.phase === "racing") {
    items.push({
      kind: "banner",
      id: "place",
      anchor: s.touch ? "top-right" : "bottom-right",
      text: ordinal(s.position),
      sub: `Lap ${s.lap} of ${s.laps}`,
      tone: s.position === 1 ? "good" : "neutral",
    });
  }
  if (s.charge !== null) {
    const full = s.charge >= 1;
    items.push({
      kind: "meter",
      id: "drift",
      anchor: driftAt,
      label: full ? "Super boost ready, let go!" : s.charge >= s.ready ? "Boost ready, let go or hold on" : "Drifting...",
      value: s.charge,
      zones: [
        [s.ready, 0.985, "accent"],
        [0.985, 1, "warn"],
      ],
      tone: full ? "warn" : s.charge >= s.ready ? "accent" : "neutral",
    });
  }
  // The flyover shows the grid; a dead speed meter would only cover a kart.
  if (s.phase !== "intro") {
    items.push({
      kind: "meter",
      id: "speed",
      anchor: speedAt,
      label: `${s.speed} km/h${s.boosting ? "   BOOST" : ""}`,
      value: s.pace,
      zones: [[0.725, 1, "accent"]],
      tone: s.boosting ? "accent" : "neutral",
    });
  }
  if (!s.touch && s.showKeys) {
    items.push({
      kind: "keys",
      id: "keys",
      anchor: "bottom-left",
      keys: [
        ["W", "Gas"],
        ["A D", "Steer"],
        ["Space", "Drift"],
        ["S", "Brake"],
      ],
    });
  }
  return items;
}
