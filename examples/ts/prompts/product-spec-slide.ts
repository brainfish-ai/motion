/** Prompt: slides / product-spec-slide. A two-column product slide: 2D copy and spec counters on the left, a turning 3D product on the right. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";

const specs = [
  { label: "battery", to: 38, suffix: " h" },
  { label: "weight", to: 182, suffix: " g" },
  { label: "colours", to: 4, suffix: "" },
];
const nodes: Record<string, Node> = {
  eyebrow: { transform: { position: [-6.6, 3, 0] }, text: { content: "INTRODUCING", font: "jetbrains_mono", size: 0.22, align: "left", letter_spacing: 0.2, material: "accent" } },
  name: { transform: { position: [-6.6, 2.05, 0] }, text: { content: "Halo One", font: "display_black", size: 0.95, align: "left", material: "white", animate_in: { preset: "fade_up", start: 0.2 } } },
  pitch: { transform: { position: [-6.6, 0.95, 0] }, text: { content: "A phone that disappears into your day.", font: "inter", size: 0.3, align: "left", max_width: 6.5, material: "dim", animate_in: { preset: "fade_up", start: 0.5 } } },
  stage: { transform: { position: [3.6, -1.9, 0] }, mesh: mesh({ cylinder: { radius: 1.9, height: 0.25 } }, { material: "stage" }) },
  phone: { transform: { position: [3.6, 0.6, 0], rotation: [0, -30, 0] } },
  body: { parent: "phone", mesh: mesh({ rounded_box: { size: [2.3, 4.6, 0.3], radius: 0.14 } }, { material: "preset:brushed_metal" }) },
  screen: { parent: "phone", transform: { position: [0, 0, 0.152] }, mesh: mesh({ rounded_box: { size: [2.1, 4.4, 0.01], radius: 0.005 } }, { material: "screen" }) },
  lens: { parent: "phone", transform: { position: [0.55, 1.75, -0.18], rotation: [90, 0, 0] }, mesh: mesh({ cylinder: { radius: 0.24, height: 0.08 } }, { material: "preset:glass" }) },
};
specs.forEach((s, i) => {
  const y = -0.6 - i * 1.05;
  const start = 0.9 + i * 0.25;
  nodes[`v${i}`] = { transform: { position: [-6.6, y, 0] }, text: { content: `${s.to}${s.suffix}`, font: "inter_bold", size: 0.5, align: "left", material: "white", dynamic: { counter: { from: 0, to: s.to, duration: 1.2, start, suffix: s.suffix } } } };
  nodes[`l${i}`] = { transform: { position: [-4.1, y - 0.05, 0] }, text: { content: s.label, font: "inter", size: 0.26, align: "left", material: "dim" } };
});

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 0.3, 14], target: [0, 0.3, 0], fov: 32 },
  lighting: { rig: "studio_soft" },
  environment: { background: { linear_gradient: { from: "#141a2c", to: "#06080f", angle: 160 } } },
  post: { bloom: 0.35, vignette: 0.25, tone_mapping: "agx" },
  materials: {
    white: { color: "#ffffff", unlit: true },
    dim: { color: "#9aa3bd", unlit: true },
    accent: { color: "#6ee7ff", unlit: true },
    stage: { preset: "ceramic", color: "#1d2233" },
    screen: { color: "#0b1530", emissive: "#2a6cff", emissive_intensity: 0.6, roughness: 0.1 },
  },
  nodes,
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      turn: track("phone", "rotation", [key(0, [0, -30, 0], "ease_in_out_sine"), key(6, [0, 330, 0])]),
      bob: track("phone", "position", [key(0, [3.6, 0.3, 0], "ease_out_back"), key(1, [3.6, 0.6, 0])]),
    },
  },
  exports: { slide: { preset: "slide_16x9", seamless_loop: false } },
});

export default scene;
