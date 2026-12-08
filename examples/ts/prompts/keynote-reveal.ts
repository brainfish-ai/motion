/** Prompt: slides / keynote-reveal. Two words on black, a white flash cut, then one ceramic object rises into a single overhead spot with its name set flush left. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import { ink, label, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 30, 9], target: [0, 30, 0], fov: 30 },
  lighting: {
    rig: null,
    lights: {
      fill: { ambient: { color: "#e9e4da", intensity: 0.06 } },
      top: { spot: { position: [2.2, 7.5, 1.2], target: [1.6, 0.8, 0], angle: 26, penumbra: 0.75, intensity: 70, color: "#fff2e4", cast_shadows: true } },
      rim: { directional: { direction: [-0.3, -0.25, 0.92], color: "#d6e0ff", intensity: 0.7 } },
    },
    shadows: { softness: 0.8 },
  },
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.05, scatter: 0 }, reflections: "none" },
  post: post({ vignette: 0.28 }),
  materials: { ...textMaterials, ...surfaces },
  nodes: {
    teaser: { transform: { position: [-3.6, 29.7, 0] }, text: { content: "One more\nthing.", font: "display_black", size: 1.05, align: "left", letter_spacing: -0.03, material: "t_bone", animate_in: { preset: "fade_up", start: 0.4 } } },
    teaserLabel: label("Keynote / 2026", [-3.58, 31.25, 0], "t_stone", 0.15),
    floor: { mesh: mesh({ plane: { size: [60, 60] } }, { material: "s_floor" }), transform: { rotation: [-90, 0, 0] } },
    plinth: { transform: { position: [1.6, 0.18, 0] }, mesh: mesh({ cylinder: { radius: 1.25, height: 0.36 } }, { material: "s_ink" }) },
    product: { transform: { position: [1.6, -1, 0] } },
    orb: { parent: "product", mesh: mesh({ sphere: { radius: 0.78 } }, { material: "s_bone" }) },
    band: { parent: "product", transform: { rotation: [90, 0, 0] }, mesh: mesh({ torus: { radius: 0.785, tube: 0.022 } }, { material: "s_accent" }) },
    name: { transform: { position: [-4.5, 2.3, 0] }, text: { content: "Orb", font: "display_black", size: 1.3, align: "left", letter_spacing: -0.04, material: "t_bone", animate_in: { preset: "fade_up", start: 4.4 } } },
    nameLabel: label("New / Home speaker", [-4.45, 3.35, 0], "t_accent", 0.15),
    tagline: { transform: { position: [-4.48, 1.45, 0] }, text: { content: "Sees the room. Hears the room.", font: "inter", size: 0.24, align: "left", material: "t_stone", animate_in: { preset: "fade_up", start: 5 } } },
  },
  shots: [
    { name: "tease", duration: 2.5, camera: { position: [0, 30, 9], target: [0, 30, 0], fov: 30 }, to: { position: [0, 30, 8.6], target: [0, 30, 0], fov: 30 }, easing: "ease_in_out_quart" },
    { name: "reveal", duration: 5.5, camera: { position: [0.4, 1.9, 11], target: [-0.6, 1.2, 0], fov: 30 }, to: { position: [0.2, 1.7, 9.4], target: [-0.6, 1.2, 0], fov: 30 }, easing: "ease_in_out_quart", transition: { flash: { color: "#ffffff", duration: 0.3 } } },
  ],
  timeline: {
    duration: 8,
    loop: "once",
    tracks: {
      rise: track("product", "position", [key(2.7, [1.6, -1, 0], "ease_out_expo"), key(4.4, [1.6, 1.15, 0])]),
      turn: track("product", "rotation", [key(2.7, [0, 0, 18], "ease_out_cubic"), key(8, [0, 70, 18])]),
    },
  },
  exports: { x: { preset: "x_16x9", seamless_loop: false } },
}));

export default scene;
