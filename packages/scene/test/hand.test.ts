// The procedural hand kit: a closed skinned skin on the WebXR joints, nail plates seated in their
// own box of the shared atlas, a grip shape, and baked maps. Coarse options keep it quick.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readGltf } from "../src/model/index.ts";
import { HAND_JOINTS, humanHand } from "../src/kits/index.ts";

const hand = humanHand({ cell: 3, triangles: 5000, textureSize: 64 });
const [skin, nails] = hand.parts;

test("humanHand rigs the skin and the nails to the 25 WebXR joints", () => {
  assert.deepEqual(
    hand.joints.map((j) => j.name),
    [...HAND_JOINTS],
  );
  assert.equal(hand.joints[0].name, "wrist");
  assert.equal(hand.joints[0].parent, undefined);
  for (const part of hand.parts) {
    const { joints, weights } = part.skin!;
    for (let v = 0; v < weights.length; v += 4) {
      const sum = weights[v] + weights[v + 1] + weights[v + 2] + weights[v + 3];
      assert.ok(Math.abs(sum - 1) < 1e-4, `${part.name} vertex ${v / 4} weights sum to ${sum}`);
      for (let c = 0; c < 4; c++) assert.ok(joints[v + c] < 25);
    }
  }
  const tips = ["index-finger-tip", "middle-finger-tip", "ring-finger-tip", "pinky-finger-tip"].map((n) => hand.skeleton.joints[n as keyof typeof hand.skeleton.joints]);
  assert.ok(tips[1][1] < tips[0][1] && tips[1][1] < tips[2][1] && tips[2][1] < tips[3][1], "the middle finger is the longest");
});

test("humanHand meshes a closed skin near the triangle budget, with a grip shape", () => {
  assert.equal(skin.name, "skin");
  assert.equal(nails.name, "nails");
  const tris = skin.mesh.indices.length / 3;
  assert.ok(tris > 4000 && tris <= 5000, `${tris} skin triangles`);
  const edges = new Map<string, number>();
  const idx = skin.mesh.indices;
  // UV seams split vertices, so count edges by position.
  const key = (i: number) => [0, 1, 2].map((c) => skin.mesh.positions[i * 3 + c].toFixed(6)).join();
  for (let t = 0; t < idx.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = key(idx[t + e]);
      const b = key(idx[t + ((e + 1) % 3)]);
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  const open = [...edges.values()].filter((n) => n !== 2).length;
  assert.equal(open, 0, "every edge has two faces");
  assert.deepEqual(
    skin.targets!.map((t) => t.name),
    ["grip"],
  );
  assert.equal(skin.targets![0].positions.length, skin.mesh.positions.length);
  assert.deepEqual(hand.stats.morphTargets, ["grip"]);
  assert.equal(hand.stats.skinTriangles, tris);
});

test("humanHand keeps the nails in their own box of the atlas", () => {
  const skinUv = skin.mesh.uvs!;
  const nailUv = nails.mesh.uvs!;
  let box = [1, 1, 0, 0];
  for (let i = 0; i < nailUv.length; i += 2) {
    box = [Math.min(box[0], nailUv[i]), Math.min(box[1], nailUv[i + 1]), Math.max(box[2], nailUv[i]), Math.max(box[3], nailUv[i + 1])];
  }
  assert.ok(box[0] >= 0 && box[1] >= 0 && box[2] <= 1 && box[3] <= 1);
  for (let i = 0; i < skinUv.length; i += 2) {
    const [u, v] = [skinUv[i], skinUv[i + 1]];
    assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1);
    assert.ok(!(u > box[0] && u < box[2] && v > box[1] && v < box[3]), `skin UV ${u},${v} inside the nail box`);
  }
});

test("humanHand bakes every map at the asked size and writes a GLB the reader parses", () => {
  const maps = hand.maps!;
  assert.deepEqual(Object.keys(maps).sort(), ["albedo", "normal", "orm", "shape", "zones"]);
  for (const map of Object.values(maps)) {
    assert.equal(map.width, 64);
    assert.equal(map.height, 64);
    assert.equal(map.data.length, 64 * 64 * 4);
  }
  const imp = readGltf(hand.glb, { src: "hand.glb" });
  assert.deepEqual(
    imp.parts.map((p) => p.name),
    ["skin", "nails"],
  );
});

test("humanHand is deterministic", () => {
  const again = humanHand({ cell: 3, triangles: 5000, textureSize: 64 });
  assert.deepEqual(again.glb, hand.glb);
  assert.deepEqual(again.maps!.albedo.data, hand.maps!.albedo.data);
});
