import { test } from "node:test";
import assert from "node:assert/strict";
import { defineScene } from "../src/index.ts";
import { defineXRScene, XR_HAND_JOINTS, xrNodeId, xrRig } from "../src/xr.ts";

test("xrRig builds hidden rays, grips and 25 joints per hand", () => {
  const { nodes, materials } = xrRig();
  for (const h of ["left", "right"] as const) {
    assert.equal(nodes[xrNodeId.ray(h)].visible, false);
    assert.equal(nodes[`${xrNodeId.ray(h)}_beam`].parent, xrNodeId.ray(h));
    assert.equal(nodes[xrNodeId.grip(h)].visible, false);
    assert.equal(nodes[xrNodeId.hand(h)].visible, false);
    for (const j of XR_HAND_JOINTS) assert.equal(nodes[xrNodeId.joint(h, j)].parent, xrNodeId.hand(h));
  }
  assert.equal(XR_HAND_JOINTS.length, 25);
  assert.equal(xrNodeId.joint("left", "index-finger-tip"), "xr_left_hand_index_finger_tip");
  assert.deepEqual(Object.keys(materials).sort(), ["xr_grip", "xr_hand", "xr_ray"]);
  assert.equal(Object.keys(xrRig({ hands: false }).nodes).length, 6);
  assert.equal(Object.keys(xrRig({ controllers: false }).nodes).length, 52);
});

test("defineXRScene adds the rig and a standing preview camera, keeping the scene's own", () => {
  const scene = defineXRScene(defineScene({ nodes: { orb: {} }, materials: { xr_ray: { color: "#ff0000" } } }));
  assert.ok(scene.nodes!.orb && scene.nodes!.xr_left_ray && scene.nodes!.xr_right_hand_wrist);
  assert.deepEqual(scene.materials!.xr_ray, { color: "#ff0000" }, "the scene's materials win");
  assert.deepEqual(scene.camera!.position, [0, 1.6, 2.5]);
  const own = defineXRScene({ camera: { position: [1, 2, 3] } }, { noRig: true, passthrough: true });
  assert.deepEqual(own.camera, { position: [1, 2, 3] });
  assert.equal(own.nodes!.xr_left_ray, undefined);
  assert.equal(own.environment!.background, "transparent");
});
