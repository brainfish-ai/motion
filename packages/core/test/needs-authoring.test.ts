import { test } from "node:test";
import assert from "node:assert/strict";
import { needsAuthoring } from "../src/needs-authoring.ts";
import { needsOutdoor } from "../src/needs-outdoor.ts";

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
  assert.equal(needsAuthoring(JSON.stringify({ post: { passes: [{ wgsl: "color=vec3(1.0)" }] } })), true);
  // custom_shader is outdoor-only at runtime (size caps).
  assert.equal(
    needsOutdoor(JSON.stringify({ materials: { m: { custom_shader: { color: "base=vec3(1.0)" } } } })),
    true,
  );
  assert.equal(
    needsAuthoring(JSON.stringify({ materials: { m: { custom_shader: { color: "base=vec3(1.0)" } } } })),
    false,
  );
});

test("key and click machines stay on the lean player", () => {
  assert.equal(needsAuthoring(machine({ key: { key: "ArrowLeft" } })), false);
  assert.equal(needsAuthoring(machine({ click: { node: "player" } })), false);
  // A node merely named "contact" is not a trigger.
  assert.equal(needsAuthoring(JSON.stringify({ nodes: { contact: { mesh: { geometry: { box: {} } } } } })), false);
});

test("outdoor world fields load the outdoor bundle", () => {
  const scenes = [
    { nodes: { grass: { mesh: { geometry: { blade: {} } } } } },
    { nodes: { grass: { mesh: { geometry: { box: {} }, wind: true } } } },
    { environment: { wind: { amount: 0.3 } } },
    { lighting: { lights: { fill: { hemisphere: { intensity: 0.5 } } } } },
    { environment: { fog: { density: 0.01, height: -4 } } },
    { environment: { fog: { density: 0.01, height_falloff: 12 } } },
    { nodes: { ground: { mesh: { geometry: { terrain: { valley: { width: 10, walls: 8, rise: 12 } } } } } } },
    { nodes: { ground: { mesh: { geometry: { terrain: { bowl: { radius: 5, depth: 3 } } } } } } },
    { nodes: { rocks: { mesh: { geometry: { box: {} }, instances: { on_terrain: { terrain: "ground", count: 9, min_y: -1 } } } } } },
    { nodes: { rocks: { mesh: { geometry: { box: {} }, instances: { on_terrain: { terrain: "ground", count: 9, max_y: 20 } } } } } },
  ];
  for (const s of scenes) {
    const json = JSON.stringify(s);
    assert.equal(needsOutdoor(json), true, json);
    assert.equal(needsOutdoor(JSON.stringify(s, null, 2)), true, JSON.stringify(s));
  }
  // Blade / wind / height fog alone stay off the authoring detector (outdoor owns them).
  assert.equal(needsAuthoring(JSON.stringify({ nodes: { grass: { mesh: { geometry: { blade: {} } } } } })), false);
  assert.equal(needsAuthoring(JSON.stringify({ environment: { wind: { amount: 0.3 } } })), false);
  assert.equal(needsAuthoring(JSON.stringify({ environment: { fog: { density: 0.01, height: -4 } } })), false);
});

test("plain heights and wind-free meshes stay on the lean player", () => {
  const scene = {
    environment: { fog: { density: 0.01, color: "#aabbcc" } },
    nodes: {
      hills: { mesh: { geometry: { terrain: { height: 6 } }, wind: false } },
      post: { mesh: { geometry: { cylinder: { radius: 0.1, height: 2 } } } },
    },
    export: { social: { width: 1080, height: 1920 } },
  };
  assert.equal(needsAuthoring(JSON.stringify(scene)), false);
  assert.equal(needsOutdoor(JSON.stringify(scene)), false);
  assert.equal(needsAuthoring(JSON.stringify(scene, null, 2)), false);
});

test("lit and dust particles load the authoring bundle while unlit particles stay on the lean player", () => {
  const dust = { nodes: { plume: { particles: { preset: "dust", count: 40 } } } };
  const lit = { nodes: { plume: { particles: { preset: "smoke", lit: true, count: 40 } } } };
  const unlit = { nodes: { sparks: { particles: { preset: "sparks", count: 40 } } } };
  assert.equal(needsAuthoring(JSON.stringify(dust)), true);
  assert.equal(needsAuthoring(JSON.stringify(dust, null, 2)), true);
  assert.equal(needsAuthoring(JSON.stringify(lit)), true);
  assert.equal(needsAuthoring(JSON.stringify(lit, null, 2)), true);
  assert.equal(needsAuthoring(JSON.stringify(unlit)), false);
});
