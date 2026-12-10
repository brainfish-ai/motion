import { test } from "node:test";
import assert from "node:assert/strict";
import { needsAuthoring } from "../src/needs-authoring.ts";

const machine = (trigger: unknown) =>
  JSON.stringify({
    nodes: { player: { mesh: { geometry: { box: {} } } }, crate: { mesh: { geometry: { box: {} } } } },
    state_machines: { game: { initial: "run", states: { run: {}, hit: {} }, transitions: [{ from: "run", to: "hit", trigger }] } },
  });

test("overlap and contact triggers load the authoring bundle (the lean player cannot read them)", () => {
  assert.equal(needsAuthoring(machine({ overlap: { a: "player", b: "crate" } })), true);
  assert.equal(needsAuthoring(machine({ contact: { a: "player", b: "crate", distance: 0.1 } })), true);
  // Pretty-printed JSON too.
  assert.equal(needsAuthoring(JSON.stringify(JSON.parse(machine({ overlap: { a: "player", b: "crate" } })), null, 2)), true);
});

test("a path collider loads the authoring bundle", () => {
  const scene = { nodes: { crates: { mesh: { geometry: { box: {} }, instances: { path: { path: "lane", count: 3, collider: { box: { size: [1, 1, 1] } } } } } } } };
  assert.equal(needsAuthoring(JSON.stringify(scene)), true);
});

test("a material shader graph loads the authoring bundle", () => {
  const graph = { nodes: { t: { input: "time" }, out: { output: { roughness: "t" } } } };
  assert.equal(needsAuthoring(JSON.stringify({ materials: { m: { shader_graph: graph } } })), true);
});

test("key and click machines stay on the lean player", () => {
  assert.equal(needsAuthoring(machine({ key: { key: "ArrowLeft" } })), false);
  assert.equal(needsAuthoring(machine({ click: { node: "player" } })), false);
  // A node merely named "contact" is not a trigger.
  assert.equal(needsAuthoring(JSON.stringify({ nodes: { contact: { mesh: { geometry: { box: {} } } } } })), false);
});
