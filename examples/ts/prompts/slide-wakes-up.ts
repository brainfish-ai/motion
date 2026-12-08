/** Prompt: slides / slide-wakes-up. A plain bullet slide fills the frame, then the bullets slide away and the camera pulls back: the slide is a card standing in a dark studio. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { accent, ink, light, post, surfaces, textMaterials, used } from "./_art.ts";

const bullets = ["Revenue up 12 percent", "Two new regions live", "Hiring three engineers"];
const nodes: Record<string, Node> = {
  floor: { transform: { position: [0, -2.27, 0], rotation: [-90, 0, 0] }, mesh: mesh({ plane: { size: [80, 80] } }, { material: "s_floor" }) },
  slide: { mesh: mesh({ rounded_box: { size: [8, 4.5, 0.06], radius: 0.02 } }, { material: "paper" }) },
  face: { parent: "slide", transform: { position: [0, 0, 0.032] }, mesh: mesh({ plane: { size: [7.96, 4.46] } }, { material: "paperFace" }) },
  index: { parent: "slide", transform: { position: [-3.55, 1.85, 0.04] }, text: { content: "03 / QUARTERLY", font: "jetbrains_mono", size: 0.13, align: "left", letter_spacing: 0.14, material: "t_stone" } },
  title: { parent: "slide", transform: { position: [-3.6, 1.05, 0.04] }, text: { content: "Q3 update", font: "inter_bold", size: 0.5, align: "left", letter_spacing: -0.02, material: "t_ink" } },
  dot: { parent: "slide", transform: { position: [3.45, 1.9, 0.04] }, mesh: mesh({ sphere: { radius: 0.06 } }, { material: "t_accent" }) },
  headline: { transform: { position: [-9.6, 3.9, -2] }, opacity: 0, text: { content: "Not another\nslide.", font: "display_black", size: 1.25, align: "left", letter_spacing: -0.03, material: "t_bone" } },
  sub: { transform: { position: [-9.55, 1.15, -2] }, opacity: 0, text: { content: "THE SAME CONTENT, STAGED IN 3D", font: "jetbrains_mono", size: 0.2, align: "left", letter_spacing: 0.14, material: "t_stone" } },
};
const tracks: Record<string, Track> = {};
bullets.forEach((b, i) => {
  const y = 0.15 - i * 0.6;
  const t = 1.8 + i * 0.08;
  nodes[`b${i}`] = { parent: "slide", transform: { position: [-3.6, y, 0.04] }, text: { content: b, font: "inter", size: 0.26, align: "left", material: "t_ink" } };
  tracks[`slide${i}`] = track(`b${i}`, "position", [key(t, [-3.6, y, 0.04], "ease_in_cubic"), key(t + 0.5, [-4.4, y, 0.04])]);
  tracks[`fade${i}`] = track(`b${i}`, "opacity", [key(t, 1, "linear"), key(t + 0.4, 0)]);
});
tracks.camPos = track("$camera", "position", [key(2.4, [0, 0, 12], "ease_in_out_quart"), key(6, [4.6, 1.4, 17.5])]);
tracks.camFov = track("$camera", "fov", [key(2.4, 20, "ease_in_out_quart"), key(6, 30)]);
tracks.camLook = track("$camera", "look_at", [key(2.4, [0, 0, 0], "ease_in_out_quart"), key(6, [-1.6, 0.6, 0])]);
tracks.turn = track("slide", "rotation", [key(2.6, [0, 0, 0], "ease_in_out_quart"), key(6, [0, -28, 0])]);
tracks.headIn = track("headline", "opacity", [key(5.4, 0, "ease_out_cubic"), key(6.2, 1)]);
tracks.headUp = track("headline", "position", [key(5.4, [-9.6, 3.6, -2], "ease_out_expo"), key(6.4, [-9.6, 3.9, -2])]);
tracks.subIn = track("sub", "opacity", [key(5.8, 0, "ease_out_cubic"), key(6.5, 1)]);

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 0, 12], target: [0, 0, 0], fov: 20 },
  lighting: light(),
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.01, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, paper: { color: "#e6e2d8", roughness: 0.92 },
    // The printed face is unlit so a slide reads as white paper, not as a grey card in a dark room.
    paperFace: { color: "#f3efe7", unlit: true }, t_accent: { color: accent, unlit: true } },
  nodes,
  timeline: { duration: 8, loop: "once", tracks },
  exports: { x: { preset: "x_16x9", seamless_loop: false } },
}));

export default scene;
