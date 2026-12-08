/** Prompt: product / unboxing-lid-reveal. A box lid lifts and a glowing object rises out. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [6, 4.2, 8], target: [0, 1.4, 0], fov: 36 },
  lighting: { rig: "three_point" },
  environment: { background: { radial_gradient: { inner: "#2b2140", outer: "#08060f" } } },
  post: { bloom: 0.8, tone_mapping: "agx", vignette: 0.3 },
  materials: {
    box: { preset: "matte_clay", color: "#f2efe8" },
    inner: { preset: "velvet", color: "#c1272d" },
    gem: { preset: "holographic", emissive: "#7fe7ff", emissive_intensity: 1.6 },
    floor: { preset: "matte_clay", color: "#1c1830" },
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [30, 30] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
    base: { transform: { position: [0, 0.5, 0] }, mesh: mesh({ rounded_box: { size: [2.4, 1, 2.4], radius: 0.04 } }, { material: "box" }) },
    liner: { transform: { position: [0, 0.9, 0] }, mesh: mesh({ box: { size: [2.2, 0.1, 2.2] } }, { material: "inner" }) },
    lid: { transform: { position: [0, 1.1, 0] }, mesh: mesh({ rounded_box: { size: [2.5, 0.22, 2.5], radius: 0.04 } }, { material: "box" }) },
    gem: { transform: { position: [0, 1.05, 0], scale: [0.01, 0.01, 0.01] }, mesh: mesh({ icosahedron: { radius: 0.5 } }, { material: "gem" }) },
    glints: { transform: { position: [0, 1.6, 0] }, particles: { preset: "sparkles", count: 120, lifetime: 2, size: 0.04, emitter: { sphere: { radius: 0.9 } }, glow: 4 } },
  },
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      lidUp: track("lid", "position", [key(0, [0, 1.1, 0], "ease_in_out_cubic"), key(1.2, [1.6, 3.1, -1.8])]),
      lidTilt: track("lid", "rotation", [key(0, [0, 0, 0], "ease_in_out_cubic"), key(1.2, [-35, 20, 0])]),
      gemUp: track("gem", "position", [key(1, [0, 1.05, 0], "ease_out_back"), key(2.4, [0, 2.2, 0])]),
      gemGrow: track("gem", "scale", [key(1, [0.01, 0.01, 0.01], "ease_out_back"), key(2.4, [1, 1, 1])]),
      gemSpin: track("gem", "rotation", [key(1, [0, 0, 0], "linear"), key(6, [0, 360, 0])]),
    },
  },
});

export default scene;
