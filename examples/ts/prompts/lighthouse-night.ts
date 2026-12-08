/** Prompt: worlds / lighthouse-night. A bone lighthouse with one vermilion band on a dark rock in an ink sea, a slow rotating beam, restrained bloom. Locked camera, seamless loop. */
import { defineScene, key, track } from "@motion-sdk/scene";
import { ink, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [4.5, 3, 18], target: [0, 4.4, 0], fov: 30 },
  lighting: {
    rig: null,
    lights: {
      fill: { ambient: { color: "#e9e4da", intensity: 0.08 } },
      moon: { directional: { direction: [0.5, -0.45, -0.75], color: "#d6e0ff", intensity: 0.9, cast_shadows: true } },
      rim: { directional: { direction: [-0.4, -0.2, 0.9], color: "#d6e0ff", intensity: 0.5 } },
    },
  },
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.03, scatter: 0 } },
  post: post({ bloom: 0.35, bloom_threshold: 1, vignette: 0.25 }),
  materials: {
    ...textMaterials,
    ...surfaces,
    sea: { color: "#121210", roughness: 0.15, water: { waves: 0.35, scale: 3, speed: 1, reflect: 1 } },
    rock: { preset: "rock", color: "#2a2925" },
    tower: { color: "#ece7dd", roughness: 0.8 },
    stripe: { color: "#ff4a1c", roughness: 0.5 },
    lamp: { color: "#fff1e2", emissive: "#fff1e2", emissive_intensity: 3 },
    beamGlow: { color: "#fff1e2", unlit: true, blend: "add", opacity: 0.014 },
  },
  nodes: {
    sea: { mesh: { geometry: { plane: { size: [300, 300] } }, material: "sea" }, transform: { rotation: [-90, 0, 0] } },
    rock: { transform: { position: [0, 0.6, 0] }, mesh: { geometry: { icosahedron: { radius: 2.6 } }, material: "rock" } },
    tower: { transform: { position: [0, 4.2, 0] }, mesh: { geometry: { cone: { radius: 1.1, height: 6, segments: 24 } }, material: "tower" } },
    band: { transform: { position: [0, 4.4, 0] }, mesh: { geometry: { cylinder: { radius: 0.82, height: 0.7 } }, material: "stripe" } },
    lantern: { transform: { position: [0, 7.4, 0] }, mesh: { geometry: { sphere: { radius: 0.45 } }, material: "lamp" } },
    beamPivot: { transform: { position: [0, 7.4, 0] } },
    beam: { parent: "beamPivot", transform: { position: [0, 0, 9], rotation: [-90, 0, 0] }, mesh: { geometry: { cone: { radius: 1.5, height: 18, segments: 32 } }, material: "beamGlow", cast_shadows: false } },
  },
  timeline: { duration: 8, loop: "loop", tracks: { sweep: track("beamPivot", "rotation", [key(0, [0, 0, 0], "linear"), key(8, [0, 360, 0])]) } },
}));

export default scene;
