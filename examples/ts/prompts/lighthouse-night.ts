/** Prompt: worlds / lighthouse-night. A rock lighthouse in a stormy moonlit sea, a rotating beam, light shafts and bloom. */
import { defineScene, key, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [4, 3, 14], target: [0, 4, 0], fov: 40 },
  lighting: { rig: "moonlight" },
  environment: { background: { sky: { zenith: "#050a1c", horizon: "#37456b", sun: { elevation: 2, azimuth: 40 }, clouds: { coverage: 0.7 } } }, fog: { color: "#0e1630", density: 0.025, scatter: 1 } },
  post: { tone_mapping: "agx", bloom: 1.1, bloom_threshold: 0.6, vignette: 0.4, rays: { from: [0.5, 0.35], strength: 1.2, length: 0.8, threshold: 0.9 } },
  materials: {
    sea: { color: "#0a1e30", roughness: 0.2, water: { waves: 0.45, scale: 3, speed: 1.2, reflect: 1 } },
    rock: { preset: "rock", color: "#3a3a44" },
    tower: { preset: "stucco", color: "#e9e4da" },
    stripe: { preset: "glossy_plastic", color: "#c8302b" },
    lamp: { preset: "neon", color: "#ffe9a8", emissive_intensity: 8 },
    beamGlow: { color: "#ffe9a8", unlit: true, blend: "add", opacity: 0.09 },
  },
  nodes: {
    sea: { mesh: { geometry: { plane: { size: [300, 300] } }, material: "sea" }, transform: { rotation: [-90, 0, 0] } },
    rock: { transform: { position: [0, 0.6, 0] }, mesh: { geometry: { icosahedron: { radius: 2.6 } }, material: "rock" } },
    tower: { transform: { position: [0, 4.2, 0] }, mesh: { geometry: { cone: { radius: 1.1, height: 6, segments: 24 } }, material: "tower" } },
    band: { transform: { position: [0, 4.4, 0] }, mesh: { geometry: { cylinder: { radius: 0.82, height: 0.7 } }, material: "stripe" } },
    lantern: { transform: { position: [0, 7.4, 0] }, mesh: { geometry: { sphere: { radius: 0.45 } }, material: "lamp" } },
    beamPivot: { transform: { position: [0, 7.4, 0] } },
    beam: { parent: "beamPivot", transform: { position: [0, 0, 7], rotation: [-90, 0, 0] }, mesh: { geometry: { cone: { radius: 2, height: 14, segments: 24 } }, material: "beamGlow", cast_shadows: false } },
    spray: { transform: { position: [0, 0.6, 3] }, particles: { preset: "spray", count: 300, lifetime: 1.4, speed: 3, direction: [0, 1, 0], spread: 40, size: 0.1 } },
  },
  timeline: { duration: 8, loop: "loop", tracks: { sweep: track("beamPivot", "rotation", [key(0, [0, 0, 0], "linear"), key(8, [0, 360, 0])]) } },
});

export default scene;
