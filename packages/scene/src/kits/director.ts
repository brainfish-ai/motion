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
}

/** Mulberry32: tiny deterministic RNG for cut lengths. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build a world-taste-style directed shot list: each preset becomes a shot
 * with a seeded hold length in `[minShot, maxShot]` and optional dolly `to`.
 *
 * ```ts
 * import { directedShots } from "@motion-sdk/scene/kits";
 * shots: directedShots(valleyPresets, { minShot: 6, maxShot: 10, seed: 11 })
 * ```
 */
export function directedShots(presets: DirectorPreset[], o: DirectorOptions = {}): Shot[] {
  const min = o.minShot ?? 6;
  const max = o.maxShot ?? 10;
  const ease = o.easing ?? "ease_in_out_cubic";
  const rand = rng(o.seed ?? 11);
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
