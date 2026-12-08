/** Prompt: slides / title-slide-3d-type. An opening slide on a bone cyclorama: ink 3D type standing on the floor and casting real shadows, one vermilion block, small grid labels. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import { bone, light, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0.8, 3.2, 15], target: [0, 1.5, 0], fov: 28 },
  lighting: light(1.5),
  environment: { background: { solid: bone }, fog: { color: bone, density: 0.01, scatter: 0 }, reflections: "none" },
  post: post({ vignette: 0.12 }),
  materials: { ...textMaterials, ...surfaces, cyc: { color: bone, roughness: 0.92, specular: 0.15, emissive: bone, emissive_intensity: 0.5 }, cycWall: { color: "#f7f3eb", unlit: true }, type: { color: "#141311", roughness: 0.55 } },
  nodes: {
    floor: { transform: { rotation: [-90, 0, 0] }, mesh: mesh({ plane: { size: [80, 80] } }, { material: "cyc" }) },
    wall: { transform: { position: [0, 10, -4] }, mesh: mesh({ plane: { size: [80, 20] } }, { material: "cycWall" }) },
    title: { transform: { position: [-5.3, 0.55, 0] }, text: { content: "Build in 3D", font: "display_black", size: 1.3, depth: 0.4, align: "left", letter_spacing: -0.03, material: "type", animate_in: { preset: "flip_in", start: 0.4, stagger: 0.05 } } },
    block: { transform: { position: [3.85, 0.3, 0.2], scale: [1, 0.001, 1] }, mesh: mesh({ box: { size: [0.6, 0.6, 0.4] } }, { material: "s_accent" }) },
    label: { transform: { position: [-6.85, 3.55, -3.98] }, text: { content: "MOTION SDK  /  LAUNCH DECK", font: "jetbrains_mono", size: 0.16, align: "left", letter_spacing: 0.14, material: "t_ink", animate_in: { preset: "fade_up", start: 1.6 } } },
    index: { transform: { position: [6.85, 3.55, -3.98] }, text: { content: "01", font: "jetbrains_mono", size: 0.16, align: "right", material: "t_ink", animate_in: { preset: "fade_up", start: 1.6 } } },
    sub: { transform: { position: [-6.85, 2.6, -3.98] }, text: { content: "Typed scenes your agent can write.", font: "inter", size: 0.34, align: "left", material: "t_ink", animate_in: { preset: "fade_up", start: 1.9 } } },
    speaker: { transform: { position: [-6.85, 3.15, -3.98] }, text: { content: "YOUR NAME  /  DECEMBER 2026", font: "jetbrains_mono", size: 0.16, align: "left", letter_spacing: 0.14, material: "t_stone", animate_in: { preset: "fade_up", start: 2.1 } } },
  },
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      block: track("block", "scale", [key(1.3, [1, 0.001, 1], "ease_out_expo"), key(2.1, [1, 1, 1])]),
      push: track("$camera", "position", [key(0, [0.8, 3.2, 15], "ease_in_out_quart"), key(6, [0.2, 2.9, 13.6])]),
    },
  },
  exports: { slide: { preset: "slide_16x9", seamless_loop: false } },
}));

export default scene;
