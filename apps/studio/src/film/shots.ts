// A trailer shot and how it is kept in the document. A `Shot` has no field for
// where it came from, so the replay it was cut from and its camera preset travel
// at the end of the name: `Ace from Mia [expert 12 @41.30 low]`.

import type { Moment, Skill } from "@motion-sdk/game";
import type { Shot, ShotCamera } from "../engine/types";

export const PRESETS = ["game", "low", "orbit", "push"] as const;
export type Preset = (typeof PRESETS)[number];
export const PRESET_LABELS: Record<Preset, string> = { game: "Game camera", low: "Low hero", orbit: "Orbit", push: "Push in" };

export const DEFAULT_SECONDS = 2;
export const MIN_SECONDS = 0.5;
export const MAX_SECONDS = 6;
/** How long a shot runs on after its moment. */
export const TAIL_SECONDS = 0.4;
export const SHOTS_WANTED = 6;

export interface MomentSource {
  skill: Skill;
  seed: number;
  /** Seconds from the start of the run. */
  time: number;
}

export interface TrailerShot {
  label: string;
  duration: number;
  preset: Preset;
  /** Absent for a shot that was not cut from a play-test. */
  source: MomentSource | null;
  camera?: ShotCamera;
  to?: ShotCamera;
  easing?: string;
  transition?: Shot["transition"];
  motion_blur?: Shot["motion_blur"];
}

const TAG = /\s*\[(beginner|intermediate|expert) (\d+) @(\d+(?:\.\d+)?) (game|low|orbit|push)\]$/;

export function toShot({ label, preset, source, ...rest }: TrailerShot): Shot {
  const tag = source ? ` [${source.skill} ${source.seed} @${source.time.toFixed(2)} ${preset}]` : "";
  const shot: Shot = { name: `${label}${tag}`, ...rest };
  for (const key of Object.keys(shot) as (keyof Shot)[]) if (shot[key] === undefined) delete shot[key];
  return shot;
}

export function fromShot({ name = "", ...rest }: Shot): TrailerShot {
  const found = TAG.exec(name);
  if (!found) return { label: name || "Shot", preset: "game", source: null, ...rest };
  const [tag, skill, seed, time, preset] = found;
  return {
    ...rest,
    label: name.slice(0, -tag.length),
    preset: preset as Preset,
    source: { skill: skill as Skill, seed: Number(seed), time: Number(time) },
  };
}

/** Labels that differ only in their numbers are the same kind of moment. */
export const momentKind = (label: string): string => label.replace(/[\d:]+/g, "").trim();

const ORDER: Preset[] = ["orbit", "low", "game", "push", "low", "orbit"];
const FINALE = /^(game|set|match|win|victory|finish)\b/i;

/** Up to `count` moments, as many kinds as there are, longest stories first. */
export function varied(moments: Moment[], count: number): Moment[] {
  const kinds = new Map<string, Moment[]>();
  const weight = (m: Moment) => Number(/\d+/.exec(m.label)?.[0] ?? 0);
  for (const moment of moments) {
    const kind = momentKind(moment.label);
    kinds.set(kind, [...(kinds.get(kind) ?? []), moment]);
  }
  const queues = [...kinds.values()].map((list) => [...list].sort((a, b) => weight(b) - weight(a)));
  const picked: Moment[] = [];
  while (picked.length < count && queues.some((q) => q.length)) {
    for (const queue of queues) {
      const next = queue.shift();
      if (next && picked.length < count) picked.push(next);
    }
  }
  return picked;
}

/** A cut of the moments, with the one that ends a game saved for last. */
export function shotsFromMoments(moments: Moment[], count = SHOTS_WANTED): TrailerShot[] {
  const picked = varied(moments, count);
  const ordered = [...picked.filter((m) => !FINALE.test(m.label)), ...picked.filter((m) => FINALE.test(m.label))];
  return ordered.map((moment, i) => ({
    label: moment.label,
    duration: DEFAULT_SECONDS,
    preset: ORDER[i % ORDER.length]!,
    source: { skill: moment.skill, seed: moment.seed, time: Number(moment.time.toFixed(2)) },
    easing: "ease_in_out",
  }));
}

/** The part of the run a shot shows. */
export function shotWindow(shot: TrailerShot): { start: number; duration: number } {
  const time = shot.source?.time ?? 0;
  return { start: Math.max(0, time + TAIL_SECONDS - shot.duration), duration: shot.duration };
}

/** The seconds of each picture of a shot at `fps`. */
export function shotTimes(shot: TrailerShot, fps: number): number[] {
  const { start, duration } = shotWindow(shot);
  return Array.from({ length: Math.max(1, Math.round(duration * fps)) }, (_, i) => start + i / fps);
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (to < 0 || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}
