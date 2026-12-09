import { test } from "node:test";
import assert from "node:assert/strict";
import { defineScene, mesh } from "../src/index.ts";
import type { Trigger } from "../src/index.ts";

test("overlap and contact triggers and path colliders are typed and stay plain JSON", () => {
  const overlap: Trigger = { overlap: { a: "player", b: "crates" } };
  const contact: Trigger = { contact: { a: "marble", b: "bin", distance: 0.05 } };
  const scene = defineScene({
    paths: { lane: { polyline: { points: [[0, 0.6, -60], [0, 0.6, 12]], closed: false } } },
    nodes: {
      player: { mesh: mesh({ box: { size: [1, 1, 1] } }) },
      crates: {
        mesh: mesh({ box: { size: [1.2, 1.2, 1.2] } }, { instances: { path: { path: "lane", count: 3, speed: 9, collider: { box: { size: [1.2, 1.2, 1.2] } } } } }),
      },
    },
    state_machines: {
      game: {
        initial: "run",
        states: { run: {}, hit: {} },
        transitions: [
          { from: "run", to: "hit", trigger: overlap },
          { from: "hit", to: "run", trigger: { after: { seconds: 1 } } },
          { from: "run", to: "hit", trigger: contact },
        ],
      },
    },
  });
  const json = JSON.parse(JSON.stringify(scene));
  assert.deepEqual(json.state_machines.game.transitions[0].trigger, { overlap: { a: "player", b: "crates" } });
  assert.deepEqual(json.state_machines.game.transitions[2].trigger, { contact: { a: "marble", b: "bin", distance: 0.05 } });
  assert.deepEqual(json.nodes.crates.mesh.instances.path.collider, { box: { size: [1.2, 1.2, 1.2] } });
  // @ts-expect-error a trigger names two nodes
  const bad: Trigger = { overlap: { a: "player" } };
  void bad;
});
