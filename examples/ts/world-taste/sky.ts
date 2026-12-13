import type { ArtDirection } from "@motion-sdk/scene/kits";
import { artLights } from "@motion-sdk/scene/kits";
import type { Environment, Light, PostFx, Sky } from "@motion-sdk/scene";

export interface SkyPack {
  lights: Record<string, Light>;
  environment: Environment;
  post: PostFx;
  sky: Sky;
}

/** Golden-hour countryside lighting, fog and grade for a world-taste scene. */
export function skyPack(dir: ArtDirection, azimuth: number, mist?: { height: number; falloff: number }): SkyPack {
  const lit = artLights(dir, azimuth);
  const sky: Sky = {
    zenith: dir.fill.sky,
    horizon: dir.fog.color,
    ground: dir.fill.ground,
    haze: 0.35,
    sun: { elevation: dir.elevation, azimuth, color: dir.sun, glow: 0.85 },
    clouds: { coverage: 0.28, scale: 1.4, speed: 0.08 },
  };
  return {
    lights: lit.lights,
    sky,
    environment: {
      background: { sky },
      reflections: "sky",
      fog: {
        color: dir.fog.color,
        density: dir.fog.density,
        ...(mist ? { height: mist.height, height_falloff: mist.falloff } : {}),
      },
      wind: { amount: 0.32, speed: 0.9 },
    },
    post: {
      bloom: 0.35,
      bloom_threshold: 1.15,
      tone_mapping: "aces",
      exposure: dir.exposure,
      grade: {
        saturation: 0.98,
        contrast: 1.04,
        temperature: 0.12,
        shadows: dir.fill.sky,
        highlights: dir.sun,
        split: 0.22,
      },
      vignette: 0.18,
    },
  };
}
