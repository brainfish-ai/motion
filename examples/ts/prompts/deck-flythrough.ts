/** Prompt: slides / deck-flythrough. Three slides placed in 3D space; the camera cuts and flies between them with a whip pan and a wipe, then pulls back to show the whole deck. */
import { defineScene, key, mesh, shape, track } from "@motion-sdk/scene";
import type { Node, Track, Vec3 } from "@motion-sdk/scene";

const A: Vec3 = [0, 0, 0];
const B: Vec3 = [11, 0, -4];
const C: Vec3 = [22, 0, 0];
const card = (at: Vec3, ry: number, material: string): Node => ({ transform: { position: at, rotation: [0, ry, 0] }, mesh: mesh({ rounded_box: { size: [8, 4.5, 0.12], radius: 0.06 } }, { material }) });
const nodes: Record<string, Node> = {
  slideA: card(A, 0, "cardDark"),
  slideB: card(B, -12, "cardLight"),
  slideC: card(C, 0, "cardAccent"),
  aTitle: { parent: "slideA", transform: { position: [0, 0.4, 0.08] }, text: { content: "The plan", font: "display_black", size: 0.9, material: "white", animate_in: { preset: "pop_in", start: 0.3 } } },
  aSub: { parent: "slideA", transform: { position: [0, -0.7, 0.08] }, text: { content: "three slides, one camera", font: "inter", size: 0.3, material: "dim", animate_in: { preset: "fade_up", start: 0.8 } } },
  bTitle: { parent: "slideB", transform: { position: [-3.4, 1.5, 0.08] }, text: { content: "How it works", font: "inter_bold", size: 0.4, align: "left", material: "ink" } },
  cBig: { parent: "slideC", transform: { position: [0, 0.3, 0.08] }, text: { content: "3x", font: "display_black", size: 1.8, material: "ink", dynamic: { counter: { from: 1, to: 3, duration: 1, start: 6.4, suffix: "x" } } } },
  cSub: { parent: "slideC", transform: { position: [0, -1.3, 0.08] }, text: { content: "faster reviews", font: "inter_bold", size: 0.34, material: "ink" } },
  stars: { transform: { position: [11, 0, -8] }, particles: { preset: "starfield", count: 300, lifetime: 8, size: 0.05, emitter: { box: { size: [50, 20, 6] } }, speed: 0.05 } },
};
const tracks: Record<string, Track> = {};
// Slide B: a three-step diagram whose circles pop in and whose links draw on during its shot.
const steps = ["Prompt", "Scene", "Frame"];
steps.forEach((s, i) => {
  const x = -2.4 + i * 2.4;
  const t = 3.4 + i * 0.5;
  nodes[`dot${i}`] = { parent: "slideB", transform: { position: [x, -0.1, 0.08], scale: [0.01, 0.01, 1] }, mesh: shape({ circle: 0.55 }, { material: `step${i}` }) };
  nodes[`dl${i}`] = { parent: "slideB", transform: { position: [x, -1.15, 0.08] }, text: { content: s, font: "inter_bold", size: 0.26, material: "ink" } };
  tracks[`pop${i}`] = track(`dot${i}`, "scale", [key(t, [0.01, 0.01, 1], "ease_out_back"), key(t + 0.4, [1, 1, 1])]);
  if (i < 2) {
    nodes[`link${i}`] = { parent: "slideB", layer: 1, transform: { position: [x, -0.1, 0.07] }, mesh: shape({ line: [[0.65, 0], [1.75, 0]], stroke: 0.06, round: true, trim: [0, 0] }, { material: "ink" }) };
    tracks[`draw${i}`] = track(`link${i}`, "trim_end", [key(t + 0.3, 0, "ease_in_out_cubic"), key(t + 0.7, 1)]);
  }
});
const front = (at: Vec3, d = 8.2): Vec3 => [at[0], at[1], at[2] + d];

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: front(A, 9.8), target: A, fov: 32 },
  lighting: { rig: "studio_soft" },
  environment: { background: { radial_gradient: { inner: "#18203a", outer: "#04050a" } } },
  post: { bloom: 0.4, vignette: 0.3, tone_mapping: "agx" },
  materials: {
    cardDark: { preset: "glossy_plastic", color: "#151b30" },
    cardLight: { color: "#f3f1ea", roughness: 0.8 },
    cardAccent: { color: "#ffd84d", roughness: 0.6 },
    white: { color: "#ffffff", unlit: true },
    dim: { color: "#9aa3c0", unlit: true },
    ink: { color: "#16171c", unlit: true },
    step0: { color: "#5b8cff", unlit: true },
    step1: { color: "#a77bff", unlit: true },
    step2: { color: "#2fc99a", unlit: true },
  },
  nodes,
  shots: [
    { name: "title", duration: 3, camera: { position: front(A, 9.8), target: A, fov: 32 }, to: { position: front(A, 9.3), target: A, fov: 32 }, easing: "ease_out_cubic" },
    { name: "diagram", duration: 3, camera: { position: [B[0] - 2, 0, B[2] + 9.8], target: B, fov: 32 }, to: { position: [B[0] - 1.9, 0, B[2] + 9.3], target: B, fov: 32 }, transition: { whip: { duration: 0.3, angle: 0 } } },
    { name: "number", duration: 2.5, camera: { position: front(C, 9.8), target: C, fov: 32 }, to: { position: front(C, 9.3), target: C, fov: 32 }, transition: { wipe: { color: "#ffd84d", duration: 0.4, angle: 0 } } },
    { name: "deck", duration: 3.5, camera: { position: front(C, 9.3), target: C, fov: 32 }, to: { position: [11, 5, 27], target: [11, 0, -1], fov: 46 }, easing: "ease_in_out_cubic" },
  ],
  timeline: { duration: 12, loop: "once", tracks },
  exports: { x: { preset: "x_16x9", seamless_loop: false } },
});

export default scene;
