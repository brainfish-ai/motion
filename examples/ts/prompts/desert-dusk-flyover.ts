/** Prompt: worlds / desert-dusk-flyover. Ridged dunes under a glowing sky, scattered rocks, a camera crane-up reveal. */
import { defineScene } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 3, 30], target: [0, 4, 0], fov: 46, move: { preset: "crane_up", easing: "ease_in_out_sine" } },
  lighting: { rig: "golden_hour" },
  environment: {
    background: { sky: { sun: { azimuth: -20, elevation: 5 }, clouds: { coverage: 0.35 }, glow: { color: "#ff8a3d", intensity: 1.5, azimuth: 20, width: 90, height: 8 } } },
    fog: { density: 0.01 },
  },
  post: { tone_mapping: "agx", bloom: 0.5, grain: 0.1, vignette: 0.25 },
  materials: { sand: { preset: "gravel", color: "#d49a5b" }, rock: { preset: "rock", color: "#7a4e3a" } },
  nodes: {
    dunes: { mesh: { geometry: { terrain: { size: [220, 220], height: 7, scale: 38, ridged: true } }, material: "sand" } },
    rocks: { parent: "dunes", mesh: { geometry: { icosahedron: { radius: 0.5 } }, material: "rock", instances: { on_terrain: { terrain: "dunes", count: 260, scale: [0.4, 2], squash: 0.6, tilt: 25, sink: 0.2, clump: 0.6, max_slope: 28 } } } },
    dust: { transform: { position: [0, 3, 0] }, particles: { preset: "smoke", count: 120, lifetime: 6, size: 1.2, emitter: { box: { size: [60, 1, 40] } }, colors: ["#e8b27a40", "#e8b27a00"] } },
  },
  timeline: { duration: 8, loop: "once" },
});

export default scene;
