import type { ArtDirection } from "@motion-sdk/scene/kits";
import { artLights, valleyGrade } from "@motion-sdk/scene/kits";
import type { Environment, Light, PostFx, Sky } from "@motion-sdk/scene";

export interface SkyPack {
  lights: Record<string, Light>;
  environment: Environment;
  post: PostFx;
  sky: Sky;
}

/** Golden-hour countryside lighting, fog and grade for a world-taste scene. */
export function skyPack(
  dir: ArtDirection,
  azimuth: number,
  mist?: { height: number; falloff: number },
): SkyPack {
  const lit = artLights(dir, azimuth);
  const sky: Sky = {
    zenith: dir.fill.sky,
    horizon: dir.fog.color,
    ground: dir.fill.ground,
    haze: 0.42,
    sun: { elevation: dir.elevation, azimuth, color: dir.sun, glow: 1.05 },
    clouds: { coverage: 0.47, scale: 1.35, speed: 0.06 },
  };
  return {
    lights: lit.lights,
    sky,
    environment: {
      background: { sky },
      reflections: "sky",
      fog: {
        color: dir.fog.color,
        // Stronger distance fog so far ridges dissolve into the sky.
        density: Math.max(dir.fog.density, 0.00055),
        ...(mist ? { height: mist.height, height_falloff: mist.falloff } : {}),
      },
      // Stronger tip bend so meadows read as wind-animated (world-taste gusts).
      wind: { amount: 0.62, speed: 1.1 },
    },
    post: {
      bloom: 0.28,
      bloom_threshold: 1.25,
      tone_mapping: "aces",
      exposure: dir.exposure,
      grade: valleyGrade(dir),
      vignette: 0.16,
      mist: 0.22,
    },
  };
}
