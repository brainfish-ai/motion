/** Prompt: game / lane-runner. A three-lane runner on an ink road: arrow keys switch lanes, bone blocks stream toward a vermilion player, hairline lane rules, no effects. A crate that reaches the player costs a life (an `overlap` trigger against the crates' path colliders); three hits end the run, Enter restarts. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node, PropertySet } from "@motion-sdk/scene";
import { ink, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const lanes = [-2.2, 0, 2.2] as const;
const nodes: Record<string, Node> = {
  road: { mesh: mesh({ plane: { size: [60, 160] } }, { material: "s_floor" }), transform: { position: [0, 0, -40], rotation: [-90, 0, 0] } },
  player: { transform: { position: [0, 0.5, 4] }, mesh: mesh({ rounded_box: { size: [1, 1, 1.4], radius: 0.18 } }, { material: "s_accent" }) },
};
nodes.stripe3 = { mesh: mesh({ plane: { size: [0.03, 160] } }, { material: "t_stone" }), transform: { position: [lanes[2] + 1.1, 0.01, -40], rotation: [-90, 0, 0] } };
lanes.forEach((x, i) => {
  nodes[`stripe${i}`] = { mesh: mesh({ plane: { size: [0.03, 160] } }, { material: "t_stone" }), transform: { position: [x - 1.1, 0.01, -40], rotation: [-90, 0, 0] } };
});
// Crates ride a looping path toward the camera in each lane at different speeds and offsets.
const paths: Record<string, { polyline: { points: [number, number, number][]; closed: boolean } }> = {};
lanes.forEach((x, i) => {
  paths[`lane${i}`] = { polyline: { points: [[x, 0.6, -60], [x, 0.6, 12]], closed: false } };
  nodes[`crates${i}`] = {
    mesh: mesh({ box: { size: [1.2, 1.2, 1.2] } }, {
      material: "block",
      // The collider is what the `overlap` trigger tests for each copy (path copies have none by default).
      instances: { path: { path: `lane${i}`, count: 3, speed: 9 + i * 2, spread: 0, collider: { box: { size: [1.2, 1.2, 1.2] } } } },
    }),
  };
});

// HUD: lives on the right, a hit flash and the game-over card in the middle.
nodes.tag = label("Runner / 03 lives", [-6.6, 4.9, 0], "t_stone", 0.2);
nodes.lives = label("Lives 3", [6.6, 4.9, 0], "t_bone", 0.2, "right");
nodes.lives2 = { ...label("Lives 2", [6.6, 4.9, 0], "t_bone", 0.2, "right"), opacity: 0 };
nodes.lives1 = { ...label("Lives 1", [6.6, 4.9, 0], "t_accent", 0.2, "right"), opacity: 0 };
nodes.hit = { ...label("Hit", [0, 3.4, 0], "t_accent", 0.42, "center"), opacity: 0 };
nodes.over = { ...label("Game over / press Enter", [0, 3.4, 0], "t_bone", 0.34, "center"), opacity: 0 };

const show = (...ids: string[]): PropertySet[] =>
  ["lives", "lives2", "lives1", "hit", "over"].map((id) => ({ target: id, property: "opacity", value: ids.includes(id) ? 1 : 0 }));
// A hit squashes and whitens the player for a second (no second hit while it shows), then the run goes on.
const hurt: PropertySet[] = [{ target: "player", property: "scale", value: [1.25, 0.7, 1.25] }, { target: "player", property: "color", value: "#d9d3c7" }];
const fine: PropertySet[] = [{ target: "player", property: "scale", value: [1, 1, 1] }];
const crash = { overlap: { a: "player", b: "crates" } };
const crates = ["crates0", "crates1", "crates2"];
nodes.crates = {};
for (const id of crates) nodes[id].parent = "crates";

const scene = defineScene(used({
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: { position: [0, 4.6, 11.5], target: [0, 0.6, -4], fov: 38 },
  lighting: light(1),
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.035, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, block: { color: "#d9d3c7", roughness: 0.8, specular: 0.2 } },
  paths,
  nodes,
  state_machines: {
    runner: {
      initial: "mid",
      states: {
        left: { set: [{ target: "player", property: "position", value: [lanes[0], 0.5, 4] }] },
        mid: { set: [{ target: "player", property: "position", value: [lanes[1], 0.5, 4] }] },
        right: { set: [{ target: "player", property: "position", value: [lanes[2], 0.5, 4] }] },
      },
      transitions: [
        { from: "mid", to: "left", trigger: { key: { key: "ArrowLeft" } }, easing: "spring_snappy", duration: 0.25 },
        { from: "right", to: "mid", trigger: { key: { key: "ArrowLeft" } }, easing: "spring_snappy", duration: 0.25 },
        { from: "mid", to: "right", trigger: { key: { key: "ArrowRight" } }, easing: "spring_snappy", duration: 0.25 },
        { from: "left", to: "mid", trigger: { key: { key: "ArrowRight" } }, easing: "spring_snappy", duration: 0.25 },
      ],
    },
    // Three lives: each crate that overlaps the player moves one step down; the third hit ends the run.
    game: {
      initial: "run3",
      states: {
        run3: { set: [...fine, ...show("lives")] },
        hit2: { set: [...hurt, ...show("lives2", "hit")] },
        run2: { set: [...fine, ...show("lives2")] },
        hit1: { set: [...hurt, ...show("lives1", "hit")] },
        run1: { set: [...fine, ...show("lives1")] },
        over: { set: [...hurt, ...show("over")] },
      },
      transitions: [
        { from: "run3", to: "hit2", trigger: crash, duration: 0 },
        { from: "hit2", to: "run2", trigger: { after: { seconds: 1 } }, duration: 0.2 },
        { from: "run2", to: "hit1", trigger: crash, duration: 0 },
        { from: "hit1", to: "run1", trigger: { after: { seconds: 1 } }, duration: 0.2 },
        { from: "run1", to: "over", trigger: crash, duration: 0 },
        { from: "over", to: "run3", trigger: { key: { key: "Enter" } }, duration: 0.2 },
      ],
    },
  },
  timeline: { duration: 8, loop: "loop" },
}));

export default scene;
