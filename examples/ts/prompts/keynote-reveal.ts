/** Prompt: slides / keynote-reveal. "One more thing." on black, a white flash cut, then a product rises into a spotlight with its name in 3D type. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 30, 8], target: [0, 30, 0], fov: 30 },
  lighting: {
    rig: "dramatic_noir",
    lights: { key: { spot: { position: [0, 7, 2], target: [0, 1, 0], angle: 28, penumbra: 0.6, intensity: 140, color: "#ffffff" } } },
  },
  environment: { background: { solid: "#000000" } },
  post: { bloom: 0.8, vignette: 0.4, tone_mapping: "agx" },
  materials: {
    white: { color: "#ffffff", unlit: true },
    dim: { color: "#9a9a9a", unlit: true },
    floor: { preset: "matte_clay", color: "#050505" },
    plinth: { preset: "matte_clay", color: "#1a1a1a" },
    ring: { preset: "neon", color: "#7aa8ff", emissive_intensity: 3 },
  },
  nodes: {
    teaser: { transform: { position: [0, 30, 0] }, text: { content: "One more thing.", font: "inter_bold", size: 0.7, material: "white", animate_in: { preset: "fade_up", start: 0.4 } } },
    floor: { mesh: mesh({ plane: { size: [40, 40] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
    plinth: { transform: { position: [0, 0.2, 0] }, mesh: mesh({ cylinder: { radius: 1.3, height: 0.4 } }, { material: "plinth" }) },
    product: { transform: { position: [0, -1.2, 0] } },
    orb: { parent: "product", mesh: mesh({ sphere: { radius: 0.8 } }, { material: "preset:holographic" }) },
    band: { parent: "product", transform: { rotation: [90, 0, 0] }, mesh: mesh({ torus: { radius: 0.82, tube: 0.04 } }, { material: "ring" }) },
    name: { transform: { position: [0, 2.8, -1.5] }, text: { content: "Orb", font: "display_black", size: 1.1, depth: 0.25, material: "preset:chrome", animate_in: { preset: "flip_in", start: 4.4, stagger: 0.08 } } },
    tagline: { transform: { position: [0, -0.5, 2] }, text: { content: "Sees the room. Hears the room.", font: "inter", size: 0.26, material: "dim", animate_in: { preset: "fade_up", start: 5.2 } } },
    glints: { transform: { position: [0, 1.4, 0] }, particles: { preset: "sparkles", count: 120, lifetime: 3, size: 0.03, emitter: { sphere: { radius: 2 } }, glow: 3, speed: 0.15 } },
  },
  shots: [
    { name: "tease", duration: 2.5, camera: { position: [0, 30, 8], target: [0, 30, 0], fov: 30 } },
    { name: "reveal", duration: 5.5, camera: { position: [0, 1.8, 10], target: [0, 1.4, 0], fov: 30 }, to: { position: [0, 1.6, 7.5], target: [0, 1.4, 0], fov: 30 }, easing: "ease_out_cubic", transition: { flash: { color: "#ffffff", duration: 0.3 } } },
  ],
  timeline: {
    duration: 8,
    loop: "once",
    tracks: {
      rise: track("product", "position", [key(2.7, [0, -1.2, 0], "ease_out_back"), key(4.2, [0, 1.3, 0])]),
      spin: track("product", "rotation", [key(2.7, [0, 0, 0], "ease_out_cubic"), key(8, [0, 220, 0])]),
    },
  },
  exports: { x: { preset: "x_16x9", seamless_loop: false } },
});

export default scene;
