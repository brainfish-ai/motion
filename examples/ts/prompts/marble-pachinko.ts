/** Prompt: game / marble-pachinko. Marbles rain through a peg board into scoring bins; the physics is baked, so it scrubs. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";

const nodes: Record<string, Node> = {
  floor: { mesh: mesh({ plane: { size: [30, 12] } }, { material: "wood" }), transform: { rotation: [-90, 0, 0] }, body: { type: "static" } },
  back: { transform: { position: [0, 5, -0.6] }, mesh: mesh({ box: { size: [9, 10, 0.2] } }, { material: "board" }), body: { type: "static" } },
  wallL: { transform: { position: [-4.6, 5, 0] }, mesh: mesh({ box: { size: [0.2, 10, 1.2] } }, { material: "wood" }), body: { type: "static" } },
  wallR: { transform: { position: [4.6, 5, 0] }, mesh: mesh({ box: { size: [0.2, 10, 1.2] } }, { material: "wood" }), body: { type: "static" } },
};
// Staggered pegs.
for (let r = 0; r < 6; r++) {
  const n = r % 2 ? 7 : 8;
  for (let c = 0; c < n; c++) {
    const x = (c - (n - 1) / 2) * 1.1;
    nodes[`peg${r}_${c}`] = { transform: { position: [x, 8 - r * 1.1, 0], rotation: [90, 0, 0] }, mesh: mesh({ cylinder: { radius: 0.09, height: 1 } }, { material: "peg" }), body: { type: "static" } };
  }
}
// Bin dividers.
for (let d = 0; d < 8; d++) {
  nodes[`div${d}`] = { transform: { position: [(d - 3.5) * 1.1 + 0.55 - 0.55, 0.9, 0] }, mesh: mesh({ box: { size: [0.08, 1.8, 1] } }, { material: "peg" }), body: { type: "static" } };
}
// Marbles dropped one by one.
const colors = ["#ff4d8d", "#ffb02e", "#7cf5c2", "#6aa8ff", "#c08bff"] as const;
for (let m = 0; m < 24; m++) {
  const x = ((m * 37) % 17) / 17 * 4 - 2;
  nodes[`marble${m}`] = { transform: { position: [x, 10.2, 0] }, color: colors[m % colors.length], mesh: mesh({ sphere: { radius: 0.22 } }, { material: "marble" }), body: { start: m * 0.35, bounce: 0.45, friction: 0.2, mass: 1 } };
}

const scene = defineScene({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [0, 5.2, 17], target: [0, 5, 0], fov: 40 },
  lighting: { rig: "three_point" },
  environment: { background: { radial_gradient: { inner: "#27324a", outer: "#0a0d16" } } },
  post: { tone_mapping: "agx", vignette: 0.3 },
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: {
    wood: { preset: "matte_clay", color: "#8a5a34" },
    board: { preset: "matte_clay", color: "#233b5c" },
    peg: { preset: "chrome" },
    marble: { preset: "glossy_plastic" },
  },
  nodes,
  timeline: { duration: 10, loop: "once" },
});

export default scene;
