/** Prompt: worlds / lighthouse-night. A white lighthouse with one red band on a dark rock in a deep blue night sea, a slow rotating beam, restrained bloom. Locked camera, seamless loop. */
import { defineScene, key, track } from "@motion-sdk/scene";
import { post, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [4.5, 3, 18], target: [0, 4.4, 0], fov: 30 },
  lighting: {
    lights: {
      fill: { ambient: { color: "#8aa0d0", intensity: 0.3 } },
      moon: { directional: { direction: [0.5, -0.45, -0.75], color: "#b9c9f0", intensity: 1.8, cast_shadows: true } },
      rim: { directional: { direction: [-0.4, -0.2, 0.9], color: "#8aa2dc", intensity: 0.5 } },
    },
  },
  environment: { background: { sky: { zenith: "#050a1a", horizon: "#16284a", ground: "#0a1426", sun: null, clouds: null, haze: 0.4 } }, fog: { color: "#0f1d38", density: 0.02, scatter: 0 }, reflections: "sky" },
  post: post({ bloom: 0.35, bloom_threshold: 1, vignette: 0.25 }),
  materials: {
    sea: { color: "#0b1d34", roughness: 0.15, water: { waves: 0.35, scale: 3, speed: 1, reflect: 0.6 } },
    rock: { preset: "rock", color: "#4a4743" },
    tower: { color: "#e6e2d8", roughness: 0.8 },
    stripe: { color: "#c3301f", roughness: 0.5 },
    lamp: { color: "#ffe2b0", emissive: "#ffd9a0", emissive_intensity: 3 },
    beamGlow: { color: "#ffe2b0", unlit: true, blend: "add", opacity: 0.014 },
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
