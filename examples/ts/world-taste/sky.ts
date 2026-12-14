/**
 * Based on world-taste by Prasenjit (@prasenx, https://x.com/prasenx) —
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak).
 */
import type { ArtDirection } from "@motion-sdk/scene/kits";
import { artLights, valleyGrade } from "@motion-sdk/scene/kits";
import type { Environment, Light, PostFx, Sky } from "@motion-sdk/scene";

export interface SkyPack {
  lights: Record<string, Light>;
  environment: Environment;
  post: PostFx;
  sky: Sky;
}

/**
 * Golden-hour countryside lighting, fog and grade for a world-taste scene.
 *
 * `azimuth` uses the world-taste convention (0 = sun at +Z, toward +X).
 * Motion `Sun.direction()` is `[sin(az)*cos(el), sin(el), -cos(az)*cos(el)]`,
 * so matching `(+sin(a), +sin(el), +cos(a))` requires `skyAz = (180 - azimuth) % 360`.
 */
export function skyPack(
  dir: ArtDirection,
  azimuth: number,
  mist?: { height: number; falloff: number },
  opts?: { skyHorizon?: `#${string}`; skyZenith?: `#${string}`; sunGlowColor?: `#${string}`; exposure?: number },
): SkyPack {
  const lit = artLights(dir, azimuth);
  const skyAz = ((180 - azimuth) % 360 + 360) % 360;
  const horizon = opts?.skyHorizon ?? dir.fog.color;
  const zenith = opts?.skyZenith ?? dir.fill.sky;
  const sunGlowColor = opts?.sunGlowColor ?? dir.sun;
  const sky: Sky = {
    zenith,
    horizon,
    ground: dir.fill.ground,
    haze: 0.35,
    sun: {
      elevation: dir.elevation,
      azimuth: skyAz,
      color: sunGlowColor,
      size: 1.8,
      glow: 1.075,
      intensity: 14,
    },
    clouds: {
      coverage: 0.47,
      color: "#ffd1a2",
      shade: "#898698",
      underlight: "#ffb264",
      scale: 1.15,
      speed: 0.02,
      layers: 2,
    },
  };
  return {
    lights: lit.lights,
    sky,
    environment: {
      background: { sky },
      reflections: "sky",
      fog: {
        // fogAway in fog.color; sunward fogSun comes from sky.horizon in outdoor apply_fog.
        color: dir.fog.color,
        density: dir.fog.density,
        ...(mist ? { height: mist.height, height_falloff: mist.falloff } : {}),
      },
      wind: { amount: 0.45, speed: 1.1 },
    },
    post: {
      bloom: 0.2,
      bloom_threshold: 1.35,
      bloom_radius: 0.55,
      tone_mapping: "aces",
      exposure: opts?.exposure ?? dir.exposure,
      grade: valleyGrade(dir),
      vignette: 0.0,
      mist: 0.0,
    },
  };
}
