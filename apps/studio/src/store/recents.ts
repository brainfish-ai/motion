// Games the user opened or created, most recent first. The browser preview has no disk, so it
// also keeps a copy of each game made here to reopen it from.

import type { GameTemplate } from "../engine/templates";
import type { Seed } from "../engine/types";

export interface RecentGame {
  id: string;
  name: string;
  /** Where it reopens from. */
  kind: "sample" | "created" | "folder";
  starter: GameTemplate | null;
  openedAt: number;
}

export const RECENT_LIMIT = 8;
const LIST = "motion-studio.recent-games";
const copy = (id: string) => `motion-studio.game.${id}`;

/** `null` where storage is missing or blocked, so recents just stay empty. */
function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function read(key: string): unknown {
  try {
    return JSON.parse(storage()?.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

export function loadRecents(): RecentGame[] {
  const list = read(LIST);
  if (!Array.isArray(list)) return [];
  return list.filter(
    (g): g is RecentGame => typeof g?.id === "string" && typeof g.name === "string" && typeof g.openedAt === "number",
  );
}

export function remember(list: RecentGame[], game: RecentGame): RecentGame[] {
  const all = [game, ...list.filter((g) => g.id !== game.id || g.kind !== game.kind)];
  const kept = all.slice(0, RECENT_LIMIT);
  try {
    for (const old of all.slice(RECENT_LIMIT)) if (old.kind === "created") storage()?.removeItem(copy(old.id));
    storage()?.setItem(LIST, JSON.stringify(kept));
  } catch {
    // A full or blocked store only costs the list on the next visit.
  }
  return kept;
}

export function saveCopy(id: string, seed: Seed) {
  try {
    storage()?.setItem(copy(id), JSON.stringify(seed));
  } catch {
    // An older copy would pass for the latest one, so it goes.
    storage()?.removeItem(copy(id));
  }
}

export function loadCopy(id: string): Seed | null {
  const seed = read(copy(id)) as Seed | null;
  return seed?.document?.scripts ? seed : null;
}
