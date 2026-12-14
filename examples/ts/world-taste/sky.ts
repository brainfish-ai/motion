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
 * `azimuth` uses the art-lights convention (0 = sun along +Z). Procedural
 * sky `Sun.direction` is 180° out from that, so the disc / glitter / haze
 * get `azimuth + 180`.
 */
export function skyPack(
  dir: ArtDirection,
  azimuth: number,
  mist?: { height: number; falloff: number },
): SkyPack {
  const lit = artLights(dir, azimuth);
  const skyAz = (azimuth + 180) % 360;
  const sky: Sky = {
    zenith: dir.fill.sky,
    horizon: dir.fog.color,
    ground: dir.fill.ground,
    // Match world-taste sky haze band without washing near grass / glitter.
    haze: 0.48,
    sun: { elevation: dir.elevation, azimuth: skyAz, color: dir.sun, glow: 1.2 },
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
        // TIME≈0.12 fogDensity (~0.00020); outdoor adds ~8.5× valley mist.
        density: Math.max(dir.fog.density, 0.0002),
        ...(mist ? { height: mist.height, height_falloff: mist.falloff } : {}),
      },
      // Stronger tip bend so meadows read as wind-animated (world-taste gusts).
      wind: { amount: 0.62, speed: 1.1 },
    },
    post: {
      // world-taste bloom rests at strength≈0.2 / threshold≈1.35 — keep glitter sharp.
      bloom: 0.22,
      bloom_threshold: 1.32,
      bloom_radius: 0.55,
      tone_mapping: "aces",
      exposure: dir.exposure,
      grade: valleyGrade(dir),
      vignette: 0.12,
      // Light diffusion only; heavy mist hid bank fade and leaf cards.
      mist: 0.18,
    },
  };
}
