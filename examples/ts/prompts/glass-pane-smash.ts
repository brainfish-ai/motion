/** Prompt: physics / glass-pane-smash. A chrome ball smashes a glass pane that shatters into chunks, sparks on impact. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [4, 2.2, 6.5], target: [0, 1.3, 0], fov: 38 },
  lighting: { rig: "dramatic_noir" },
  environment: { background: { radial_gradient: { inner: "#1b2233", outer: "#05070c" } } },
  post: { bloom: 0.6, tone_mapping: "agx", vignette: 0.35 },
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: { floor: { preset: "brushed_metal", color: "#1c2029" }, pane: { preset: "glass", color: "#aee7ff" }, frame: { preset: "matte_clay", color: "#3b3f4a" } },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [40, 40] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
    postL: { transform: { position: [-1.7, 1.4, 0] }, mesh: mesh({ box: { size: [0.25, 2.8, 0.4] } }, { material: "frame" }), body: { type: "static" } },
    postR: { transform: { position: [1.7, 1.4, 0] }, mesh: mesh({ box: { size: [0.25, 2.8, 0.4] } }, { material: "frame" }), body: { type: "static" } },
    pane: { transform: { position: [0, 1.4, 0] }, mesh: mesh({ box: { size: [3.2, 2.4, 0.12] } }, { material: "pane" }), shatter: { start: 0.9, pieces: [9, 7, 1], speed: 5, from: [0, 1.4, 1] } },
    ball: { transform: { position: [0, 1.4, 8] }, mesh: mesh({ sphere: { radius: 0.5 } }, { material: "preset:chrome" }), body: { mass: 30, velocity: [0, 0.3, -12], bounce: 0.2 } },
    burst: { transform: { position: [0, 1.4, 0.2] }, particles: { preset: "sparks", count: 200, lifetime: 0.9, speed: 6, size: 0.04, glow: 4, spread: 80, direction: [0, 0.2, 1], gravity: [0, -8, 0] } },
  },
  timeline: { duration: 4, loop: "once", tracks: { burstOn: track("burst", "opacity", [key(0, 0, "linear"), key(0.85, 0, "linear"), key(0.9, 1, "linear")]) } },
});

export default scene;
