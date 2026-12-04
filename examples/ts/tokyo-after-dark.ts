/**
 * HAND-AUTHORED scene (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * Tokyo after dark: our own take on the Littlest Tokyo diorama. Night falls,
 * the shop interiors flicker on, neon and paper-lantern light spill onto
 * the street, and a light rain catches the glow. The train still runs on
 * the model's 10 s keyframe clip. A slow three-shot camera choreography
 * plays until you grab the view; double-click hands it back.
 *
 * Model: "Littlest Tokyo" by Glen Fox
 * (https://artstation.com/artwork/1AGwX), CC BY 4.0
 * (https://creativecommons.org/licenses/by/4.0/), converted as in
 * littlest-tokyo.ts. The lighting, rain, shots and timing are ours.
 *
 *   node examples/ts/tokyo-after-dark.ts
 */
import { defineScene, key, track, type Scene } from "@motion-sdk/scene";
import { tokyo, VIEW } from "./littlest-tokyo.ts";

const city = tokyo({
  // Lit shop interiors carry the night: bright enough to bloom.
  interiors: { emissive: "#ffd7a1", emissive_intensity: 3 },
  // Glass picks up the street light.
  glassmat: { roughness: 0.02 },
  glass_transp: { color: "#0d1a22", opacity: 0.55 },
});

export const scene: Scene = defineScene({
  meta: { title: "Tokyo after dark", description: "Littlest Tokyo at night: lit shops, neon spill, rain and a camera choreography. Model by Glen Fox, CC BY 4.0." },
  seed: 11,
  canvas: { width: 1600, height: 900, fps: 30 },
  camera: { ...VIEW, near: 0.05, far: 100 },
  environment: {
    background: {
      sky: {
        zenith: "#03050f", horizon: "#1a1430", ground: "#05060b", haze: 0.35,
        sun: { azimuth: 210, elevation: 32, color: "#dfe6ff", size: 1.2, glow: 0.15, intensity: 1.2 },
        clouds: { coverage: 0.35, color: "#2a2840", shade: "#0a0a16", underlight: "#5a2c55", speed: 0.01, layers: 2, scale: 1 },
        glow: { color: "#c04a9a", height: 10, intensity: 0.25, azimuth: 30, width: 200 },
      },
    },
    fog: { color: "#120c1c", density: 0.03, scatter: 0.5 },
    reflections: "night",
  },
  lighting: {
    rig: null,
    lights: {
      moon: { directional: { direction: [0.5, -0.8, -0.35], color: "#8ea4ff", intensity: 0.45, cast_shadows: true } },
      sky: { ambient: { color: "#2b3156", intensity: 0.5 } },
      // Shopfront spill along the two street sides.
      shop_a: { point: { position: [-0.45, -0.45, 1.65], color: "#ffb25e", intensity: 2.2, range: 2.4 } },
      shop_b: { point: { position: [0.9, -0.45, 1.6], color: "#ffc27a", intensity: 2.0, range: 2.4 } },
      shop_c: { point: { position: [2.25, -0.5, 0.5], color: "#ff9a52", intensity: 1.6, range: 2.2 } },
      // Neon accents high on the facades.
      neon_pink: { point: { position: [1.7, 1.1, 1.5], color: "#ff4fae", intensity: 1.5, range: 2.4 } },
      neon_cyan: { point: { position: [-1.9, 1.4, 0.9], color: "#3cd8ff", intensity: 1.8, range: 2.6 } },
    },
    shadows: { softness: 1.2, strength: 0.7 },
  },
  textures: city.textures,
  materials: city.materials,
  nodes: {
    ...city.nodes,
    rain: {
      transform: { position: [0.2, 4.2, 0] },
      particles: {
        preset: "snow", count: 3500, emitter: { box: { size: [6, 0.3, 6] } }, direction: [0.05, -1, 0.02], spread: 1,
        speed: 7, lifetime: 0.8, gravity: [0, 0, 0], drag: 0, size: 0.004, grow: 0.004, stretch: 0.012,
        colors: ["#c9c2ffaa", "#c9c2ff88"], glow: 1,
      },
    },
  },
  shots: [
    { name: "arrive", duration: 4, easing: "ease_in_out_sine", camera: { position: [6.5, 3.2, 9.5], target: [0, 0.7, 0], fov: 38 }, to: { position: [4.2, 1.2, 6.4], target: [0.3, 0.3, 0.4], fov: 36 } },
    { name: "street", duration: 3, easing: "ease_in_out_sine", camera: { position: [3.1, -0.35, 3.6], target: [0.4, -0.45, 0.9], fov: 42 }, to: { position: [1.6, -0.3, 4.0], target: [0.2, -0.4, 1.0], fov: 42 } },
    { name: "rooftop", duration: 3, easing: "ease_in_out_sine", camera: { position: [-2.6, 4.4, 5.2], target: [0.6, 2.4, 0.2], fov: 34 }, to: { position: [-4.4, 3.4, 6.6], target: [0.3, 1.3, 0.2], fov: 38 } },
  ],
  timeline: {
    duration: 10,
    loop: "loop",
    tracks: {
      // The shops flicker on as the loop starts, and stay lit.
      lights_on: track("tokyo_interiors", "emissive_intensity", [
        key(0, 0.2), key(0.35, 2.4), key(0.45, 0.6), key(0.7, 3), key(0.8, 1.2), key(1.1, 3),
        key(9.2, 3), key(10, 0.2, "ease_in_cubic"),
      ]),
    },
  },
  post: {
    tone_mapping: "agx", exposure: 0.2, msaa: 4, bloom: 0.9, bloom_radius: 0.7, bloom_threshold: 0.9,
    vignette: 0.35, grain: 0.03,
    grade: { contrast: 1.08, saturation: 1.1, shadows: "#0c0a1c", highlights: "#ffe6cc", split: 0.25 },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
