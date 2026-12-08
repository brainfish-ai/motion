/** Prompt: slides / deck-flythrough. Three slides standing like panels on a dark gallery floor; the camera cuts between them with a whip pan and a wipe, then pulls back to show the deck. */
import { defineScene, key, mesh, shape, track } from "@motion-sdk/scene";
import type { Node, Track, Vec3 } from "@motion-sdk/scene";
import { bone, ink, light, post, surfaces, textMaterials, used } from "./_art.ts";

const A: Vec3 = [0, 0, 0];
const B: Vec3 = [10.5, 0, -3];
const C: Vec3 = [21, 0, 0];
const floorY = -2.27;
const panel = (at: Vec3, ry: number): Node => ({ transform: { position: at, rotation: [0, ry, 0] }, mesh: mesh({ rounded_box: { size: [8, 4.5, 0.08], radius: 0.02 } }, { material: "paper" }) });
const mono = (parent: string, content: string, x: number, y: number, material = "t_stone", align: "left" | "right" = "left"): Node => ({ parent, transform: { position: [x, y, 0.05] }, text: { content, font: "jetbrains_mono", size: 0.12, align, letter_spacing: 0.14, material } });
// The printed face is unlit so a slide reads as white paper, not as a grey card in a dark room.
const face = (parent: string): Node => ({ parent, transform: { position: [0, 0, 0.042] }, mesh: mesh({ plane: { size: [7.96, 4.46] } }, { material: "paperFace" }) });
const nodes: Record<string, Node> = {
  floor: { transform: { position: [0, floorY, 0], rotation: [-90, 0, 0] }, mesh: mesh({ plane: { size: [120, 120] } }, { material: "s_floor" }) },
  slideA: panel(A, 0),
  slideB: panel(B, -10),
  slideC: panel(C, 0),
  faceA: face("slideA"),
  faceB: face("slideB"),
  faceC: face("slideC"),
  aIdx: mono("slideA", "01 / PLAN", -3.6, 1.85),
  aTitle: { parent: "slideA", transform: { position: [-3.62, 0.2, 0.05] }, text: { content: "The plan", font: "display_black", size: 1.1, align: "left", letter_spacing: -0.035, material: "t_ink", animate_in: { preset: "fade_up", start: 0.3 } } },
  aSub: { parent: "slideA", transform: { position: [-3.6, -1.6, 0.05] }, text: { content: "Three slides, one camera.", font: "inter", size: 0.24, align: "left", material: "t_ink" } },
  bIdx: mono("slideB", "02 / HOW IT WORKS", -3.6, 1.85),
  cIdx: mono("slideC", "03 / RESULT", -3.6, 1.85),
  cBig: { parent: "slideC", transform: { position: [-3.62, 0.0, 0.05] }, text: { content: "3x", font: "display_black", size: 2.3, align: "left", letter_spacing: -0.04, material: "t_accent", dynamic: { counter: { from: 1, to: 3, duration: 0.9, start: 6.3, suffix: "x" } } } },
  cSub: { parent: "slideC", transform: { position: [-3.6, -1.6, 0.05] }, text: { content: "Faster reviews.", font: "inter_bold", size: 0.3, align: "left", material: "t_ink" } },
};
const tracks: Record<string, Track> = {};
// Slide B: a three-step diagram. Rings pop in, hairline links draw on, the last step fills with the accent.
["Prompt", "Scene", "Frame"].forEach((s, i) => {
  const x = -2.6 + i * 2.6;
  const t = 3.4 + i * 0.45;
  nodes[`dot${i}`] = { parent: "slideB", transform: { position: [x, 0.05, 0.05], scale: [0.01, 0.01, 1] }, mesh: shape({ circle: 0.5, ...(i === 2 ? {} : { stroke: 0.03 }) }, { material: i === 2 ? "t_accent" : "t_ink" }) };
  nodes[`dl${i}`] = { parent: "slideB", transform: { position: [x, -0.9, 0.05] }, text: { content: s.toUpperCase(), font: "jetbrains_mono", size: 0.14, letter_spacing: 0.14, material: "t_ink" } };
  tracks[`pop${i}`] = track(`dot${i}`, "scale", [key(t, [0.01, 0.01, 1], "ease_out_expo"), key(t + 0.5, [1, 1, 1])]);
  if (i < 2) {
    nodes[`link${i}`] = { parent: "slideB", transform: { position: [x, 0.05, 0.05] }, mesh: shape({ line: [[0.6, 0], [2.0, 0]], stroke: 0.02, trim: [0, 0] }, { material: "t_ink" }) };
    tracks[`draw${i}`] = track(`link${i}`, "trim_end", [key(t + 0.3, 0, "ease_in_out_quart"), key(t + 0.75, 1)]);
  }
});
const front = (at: Vec3, d: number): Vec3 => [at[0], at[1] + 0.2, at[2] + d];

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: front(A, 10.4), target: A, fov: 30 },
  lighting: light(),
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.01, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, paper: { color: "#e6e2d8", roughness: 0.92 }, paperFace: { color: "#f3efe7", unlit: true } },
  nodes,
  shots: [
    { name: "plan", duration: 3, camera: { position: front(A, 10.6), target: A, fov: 30 }, to: { position: front(A, 10.0), target: A, fov: 30 }, easing: "ease_in_out_quart" },
    { name: "diagram", duration: 3, camera: { position: [B[0] - 1.9, 0.2, B[2] + 10.4], target: B, fov: 30 }, to: { position: [B[0] - 1.8, 0.2, B[2] + 9.9], target: B, fov: 30 }, easing: "ease_in_out_quart", transition: { whip: { duration: 0.3, angle: 0 } } },
    { name: "result", duration: 2.5, camera: { position: front(C, 10.6), target: C, fov: 30 }, to: { position: front(C, 10.0), target: C, fov: 30 }, easing: "ease_in_out_quart", transition: { wipe: { color: bone, duration: 0.4, angle: 0 } } },
    { name: "deck", duration: 3.5, camera: { position: front(C, 10.0), target: C, fov: 30 }, to: { position: [10.5, 3.2, 29], target: [10.5, -0.4, -1], fov: 40 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 12, loop: "once", tracks },
  exports: { x: { preset: "x_16x9", seamless_loop: false } },
}));

export default scene;
