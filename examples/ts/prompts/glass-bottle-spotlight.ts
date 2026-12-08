/** Prompt: product / glass-bottle-spotlight. A glass bottle on a dark set with a slow push-in. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [0, 1.9, 13], target: [0, 1.5, 0], fov: 28, move: { preset: "dolly_in", easing: "ease_in_out_sine" } },
  lighting: { rig: "dramatic_noir", lights: { rim: { spot: { position: [-3, 4, -3], target: [0, 1.4, 0], angle: 35, penumbra: 0.7, intensity: 90, color: "#7fb4ff" } } } },
  environment: { background: { radial_gradient: { inner: "#10192a", outer: "#030409" } }, fog: { color: "#050810", density: 0.03 } },
  post: { bloom: 0.9, bloom_threshold: 0.8, vignette: 0.45, tone_mapping: "agx", grain: 0.15 },
  materials: {
    glass: { preset: "glass", color: "#9fe3ff" },
    liquid: { preset: "glossy_plastic", color: "#2b7de0", transmission: 0.5, opacity: 0.85 },
    cap: { preset: "gold" },
    stage: { preset: "matte_clay", color: "#0a0d14" },
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [30, 30] } }, { material: "stage" }), transform: { rotation: [-90, 0, 0] } },
    bottle: { transform: { position: [0, 0.02, 0] } },
    body: { parent: "bottle", transform: { position: [0, 1.1, 0] }, mesh: mesh({ cylinder: { radius: 0.55, height: 2.2 } }, { material: "glass" }) },
    liquid: { parent: "bottle", transform: { position: [0, 0.95, 0] }, mesh: mesh({ cylinder: { radius: 0.46, height: 1.7 } }, { material: "liquid" }) },
    neck: { parent: "bottle", transform: { position: [0, 2.5, 0] }, mesh: mesh({ cylinder: { radius: 0.2, height: 0.6 } }, { material: "glass" }) },
    cap: { parent: "bottle", transform: { position: [0, 2.95, 0] }, mesh: mesh({ cylinder: { radius: 0.26, height: 0.3 } }, { material: "cap" }) },
    dust: { transform: { position: [0, 1.5, 0] }, particles: { preset: "sparkles", count: 160, lifetime: 4, size: 0.03, emitter: { sphere: { radius: 2.4 } }, glow: 3, speed: 0.1 } },
  },
  timeline: {
    duration: 6,
    loop: "once",
    tracks: { turn: track("bottle", "rotation", [key(0, [0, -25, 0], "ease_out_cubic"), key(6, [0, 25, 0])]) },
  },
});

export default scene;
