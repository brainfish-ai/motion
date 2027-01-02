// The four starter games the New game screen offers, and how a description picks one.

import { TEMPLATE_LABELS, nameFrom, type GameTemplate } from "../../engine/templates";

export interface Starter {
  id: GameTemplate;
  summary: string;
  changes: string[];
  words: RegExp;
}

export const STARTERS: Starter[] = [
  {
    id: "street-tennis",
    summary: "Rallies on a caged rooftop court against an opponent with three skill levels.",
    changes: ["Court and city", "Players", "Shot speeds", "Rules"],
    words: /\b(tennis|racket|racquet)/g,
  },
  {
    id: "tower-siege",
    summary: "Aim a catapult and knock three castles apart, one stone at a time.",
    changes: ["Castles", "Stones", "Aiming"],
    words: /\b(siege|catapult|tower|castle)/g,
  },
  {
    id: "kart-arena",
    summary: "Drift for boosts across two circuits against computer rivals.",
    changes: ["Circuits", "Handling", "Rivals"],
    words: /\b(go-?)?(kart|race[srd]?\b|racing|drive[rs]?\b|driving)/g,
  },
  {
    id: "domino-puzzler",
    summary: "Set the missing dominoes on the chalk line, then tip the red one.",
    changes: ["Puzzles", "Spare pieces", "Pace"],
    words: /\b(domino|puzzle)/g,
  },
];

export const DEFAULT_STARTER: GameTemplate = "street-tennis";

/** The starter a description mentions most, and of equals the one it mentions first. */
export function starterFor(prompt: string): GameTemplate {
  const text = prompt.toLowerCase();
  let best = { id: DEFAULT_STARTER, hits: 0, at: Infinity };
  for (const { id, words } of STARTERS) {
    const found = [...text.matchAll(words)];
    const at = found[0]?.index ?? Infinity;
    if (found.length > best.hits || (found.length === best.hits && at < best.at)) best = { id, hits: found.length, at };
  }
  return best.id;
}

const SMALL_TALK = /\b(i|want|would|like|please|lets|let's|can|you|game|where|with|is|are|it|that|at|as|into|about|your|our)\b/gi;

/** A short name from the description, or the starter's own, numbered past the names in use. */
export function gameName(prompt: string, starter: GameTemplate, taken: string[]): string {
  const words = prompt.replace(SMALL_TALK, " ").trim();
  const name = words ? nameFrom(words, starter) : TEMPLATE_LABELS[starter];
  let candidate = name;
  for (let n = 2; taken.includes(candidate); n++) candidate = `${name} ${n}`;
  return candidate;
}

export function ago(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

const images = import.meta.glob<string>("../../assets/starters/*.webp", { eager: true, query: "?url", import: "default" });

export const thumbnail = (id: string | null): string | undefined => images[`../../assets/starters/${id}.webp`];
