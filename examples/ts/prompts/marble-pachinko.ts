/** Prompt: game / marble-pachinko. Ink marbles rain through ink pegs on a bone board into bins, one vermilion marble among them; the physics is baked, so it scrubs. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";
import { real, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const nodes: Record<string, Node> = {
  floor: { mesh: mesh({ plane: { size: [30, 12] } }, { material: "sweep" }), transform: { rotation: [-90, 0, 0] }, body: { type: "static" } },
  back: { transform: { position: [0, 5, -0.6] }, mesh: mesh({ box: { size: [9, 10, 0.2] } }, { material: "board" }), body: { type: "static" } },
  wallL: { transform: { position: [-4.6, 5, 0] }, mesh: mesh({ box: { size: [0.2, 10, 1.2] } }, { material: "wood" }), body: { type: "static" } },
  wallR: { transform: { position: [4.6, 5, 0] }, mesh: mesh({ box: { size: [0.2, 10, 1.2] } }, { material: "wood" }), body: { type: "static" } },
  // Invisible front pane: the back, walls and pane make a slot, so a marble that kicks off a peg cannot leave the board towards the camera.
  pane: { transform: { position: [0, 5.6, 0.7] }, body: { type: "static", shape: { box: { size: [9, 11.6, 0.2] } } } },
};
nodes.tag = label("Pachinko / 24 drops", [-4.5, 10.75, 0], "t_ink", 0.2);
nodes.index = label("Bin 1-8", [4.5, 10.75, 0], "t_stone", 0.2, "right");
// Staggered pegs.
for (let r = 0; r < 6; r++) {
  const n = r % 2 ? 7 : 8;
  for (let c = 0; c < n; c++) {
    const x = (c - (n - 1) / 2) * 1.1;
    nodes[`peg${r}_${c}`] = { transform: { position: [x, 8 - r * 1.1, 0], rotation: [90, 0, 0] }, mesh: mesh({ cylinder: { radius: 0.09, height: 1 } }, { material: "peg" }), body: { type: "static", shape: { capsule: { radius: 0.09, length: 0.82 } } } };
  }
}
// Bin dividers.
for (let d = 0; d < 8; d++) {
  nodes[`div${d}`] = { transform: { position: [(d - 3.5) * 1.1 + 0.55 - 0.55, 0.9, 0] }, mesh: mesh({ box: { size: [0.08, 1.8, 1] } }, { material: "peg" }), body: { type: "static" } };
}
// Marbles dropped one by one. They hang above the board until their start time, so they must not overlap
// each other there: eight columns 0.9 apart (a marble is 0.44 wide) in three rows 0.5 apart, in a fixed
// shuffled order (3 is coprime with 8, so every column is used) instead of a formula that repeats an x.
for (let m = 0; m < 24; m++) {
  const x = (((m * 3) % 8) - 3.5) * 0.9;
  const y = 10.2 + Math.floor(m / 8) * 0.5;
  nodes[`marble${m}`] = { transform: { position: [x, y, 0] }, mesh: mesh({ sphere: { radius: 0.22 } }, { material: m === 13 ? "prize" : "marble" }), body: { start: m * 0.35, bounce: 0.45, friction: 0.2, mass: 1 } };
}

const scene = defineScene(used({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [0, 5.4, 24], target: [0, 5.1, 0], fov: 32 },
  lighting: light(1.35),
  environment: { background: { solid: real.sweep }, fog: { color: real.sweep, density: 0.01, scatter: 0 }, reflections: "studio" },
  post: post(),
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: {
    ...textMaterials,
    sweep: real.paperSweep,
        wood: { color: "#4a3323", roughness: 0.65, specular: 0.4 },
    board: { color: "#e6cc9c", roughness: 0.75, specular: 0.3 },
    peg: { color: "#e0c070", metalness: 1, roughness: 0.3 },
    marble: { color: "#c9ccce", metalness: 1, roughness: 0.15 },
    prize: { color: "#b3261e", roughness: 0.12 },
  },
  nodes,
  timeline: { duration: 10, loop: "once" },
}));

export default scene;
