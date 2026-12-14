import type { Easing, Shot, ShotCamera } from "../generated.ts";

export interface DirectorPreset {
  name: string;
  /** Hold length in seconds before the next cut (ignored when `minShot`/`maxShot` set). */
  duration?: number;
  camera: ShotCamera;
  /** Dolly end; eases with `easing` over the shot. */
  to?: ShotCamera;
}

export interface DirectorOptions {
  /** Inclusive range of cut lengths in seconds (world-taste default 6..10). */
  minShot?: number;
  maxShot?: number;
  /** Seed for deterministic cut lengths (world-taste director uses 11). */
  seed?: number;
  /** Dolly easing (default `ease_in_out_cubic` ≈ smootherstep). */
  easing?: Easing;
  /**
   * When set, replicate world-taste's random cut director (`nextShot()` with
   * mulberry32 `seed`, never repeating the current preset, starting from
   * `start` or `presets[0].name`) for this many cuts.
   */
  cuts?: number;
  /** Starting preset name before the first random cut (default `presets[0].name`). */
  start?: string;
}

/** Mulberry32: exact deterministic RNG from world-taste core.js. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build a world-taste-style directed shot list: each preset becomes a shot
 * with a seeded hold length in `[minShot, maxShot]` and optional dolly `to`.
 * Pass `cuts` to match world-taste's random-cut director (`seed: 11`).
 *
 * ```ts
 * import { directedShots } from "@motion-sdk/scene/kits";
 * shots: directedShots(valleyPresets, { minShot: 6, maxShot: 10, seed: 11, cuts: 6 })
 * ```
 */
export function directedShots(presets: DirectorPreset[], o: DirectorOptions = {}): Shot[] {
  const min = o.minShot ?? 6;
  const max = o.maxShot ?? 10;
  const ease = o.easing ?? "ease_in_out_cubic";
  const rand = rng(o.seed ?? 11);
  if (o.cuts && o.cuts > 0 && presets.length > 0) {
    const out: Shot[] = [];
    let cur = o.start ?? presets[0].name;
    for (let i = 0; i < o.cuts; i++) {
      const pool = presets.filter((p) => p.name !== cur);
      const picked = pool.length ? pool[Math.floor(rand() * pool.length)] : presets[0];
      const duration = picked.duration ?? min + rand() * (max - min);
      const shot: Shot = {
        name: picked.name,
        duration: Math.round(duration * 1000) / 1000,
        camera: picked.camera,
        easing: ease,
      };
      if (picked.to) shot.to = picked.to;
      out.push(shot);
      cur = picked.name;
    }
    return out;
  }
  return presets.map((p) => {
    const duration = p.duration ?? min + rand() * (max - min);
    const shot: Shot = {
      name: p.name,
      duration: Math.round(duration * 100) / 100,
      camera: p.camera,
      easing: ease,
    };
    if (p.to) shot.to = p.to;
    return shot;
  });
}

/** Sum of shot durations — handy for `timeline.duration`. */
export function directorDuration(shots: Shot[]): number {
  return shots.reduce((n, s) => n + (s.duration ?? 0), 0);
}
