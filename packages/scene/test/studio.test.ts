import { test } from "node:test";
import assert from "node:assert/strict";
import type { Light, Vec3 } from "../src/generated.ts";
import { mesh } from "../src/index.ts";
import { cyclorama, cycloramaNode, studio, studioScene, type StudioTone } from "../src/kits/index.ts";
import { bounds, faceNormal, isWatertight, len, sub } from "../src/model/index.ts";

const TONES: StudioTone[] = ["white", "grey", "charcoal", "black"];
type Spot = { intensity?: number; position: Vec3; target?: Vec3; angle?: number; penumbra?: number; cast_shadows?: boolean };
const spots = (lights: Record<string, Light>): [string, Spot][] =>
  Object.entries(lights).flatMap(([id, l]): [string, Spot][] => ("spot" in l && l.spot ? [[id, l.spot]] : []));
const spotMap = (lights: Record<string, Light>): Record<string, Spot> => Object.fromEntries(spots(lights));
/** Light reaching the spot's target, after the renderer's 1 / (1 + 0.08 d²) falloff. */
const landed = (s: Spot) =>
  (s.intensity ?? 1) / (1 + 0.08 * len(sub(s.position, s.target ?? [0, 0, 0])) ** 2);

test("cyclorama is a closed sheet: flat floor, round cove, upright wall", () => {
  const p = cyclorama({ width: 10, front: 6, back: 3, height: 5, radius: 2, segments: 8, thickness: 0.2 });
  assert.ok(isWatertight(p));
  const b = bounds(p);
  assert.deepEqual(b.min.map((v) => +v.toFixed(6)), [-5, -0.2, -3.2]);
  assert.deepEqual(b.max.map((v) => +v.toFixed(6)), [5, 5, 6]);
  // The visible sheet is the first face of each quartet after the front cap: floor up, wall toward +z.
  const steps = (p.faces.length - 2) / 4;
  const normals = Array.from({ length: steps }, (_, i) => faceNormal(p, 1 + 4 * i));
  assert.deepEqual(normals[0].map((v) => +v.toFixed(6)), [0, 1, 0]);
  assert.deepEqual(normals.at(-1)!.map((v) => +v.toFixed(6)), [0, 0, 1]);
  for (let i = 1; i < normals.length; i++) {
    const turn = (Math.acos(Math.min(1, normals[i].reduce((s, v, k) => s + v * normals[i - 1][k], 0))) * 180) / Math.PI;
    assert.ok(turn <= 90 / 8 + 1e-6, `the cove turns ${turn.toFixed(2)}° per step, no crease`);
  }
});

test("cyclorama UVs run in metres along the sheet, unbroken through the cove", () => {
  const p = cyclorama({ width: 8, front: 4, back: 2, height: 3, radius: 1, segments: 16 });
  const uv = p.uv!;
  assert.equal(uv.length, p.verts.length);
  const front = p.verts.map((v, i) => [v, uv[i]] as const).filter((_, i) => i % 4 === 0);
  for (let i = 1; i < front.length; i++) {
    const step = len(sub(front[i][0], front[i - 1][0]));
    assert.ok(Math.abs(front[i][1][1] - front[i - 1][1][1] - step) < 1e-9, "v advances by the distance walked");
  }
  const arc = Math.PI / 2;
  const chord = 16 * 2 * Math.sin(arc / 32);
  assert.ok(Math.abs(front.at(-1)![1][1] - (4 + 1 + chord + 2)) < 1e-9, "front + floor to the cove + cove + wall");
  assert.deepEqual([uv[0][0], uv[1][0]], [-4, 4]);
});

test("cycloramaNode places a shadow-receiving model", () => {
  const n = cycloramaNode({ material: "paper", position: [0, 0, -1] });
  assert.deepEqual(n.transform, { position: [0, 0, -1] });
  assert.equal(n.mesh?.material, "paper");
  assert.equal(n.mesh?.cast_shadows, false);
  const geometry = n.mesh!.geometry;
  assert.ok("model" in geometry && geometry.model?.src.startsWith("data:model/gltf-binary;base64,"));
  assert.equal(cycloramaNode().transform, undefined);
});

test("studio is a three-point rig in AgX with a backdrop, using only fields every build has", () => {
  for (const tone of TONES) {
    const st = studio({ tone });
    assert.equal(st.post.tone_mapping, "agx");
    assert.ok(st.post.exposure! >= -8 && st.post.exposure! <= 8);
    assert.equal(st.post.ao, undefined);
    assert.equal(st.lighting.shadows?.light_size, undefined);
    assert.deepEqual(Object.keys(st.lighting.lights!), ["studio_key", "studio_fill", "studio_rim", "studio_wash", "studio_ambient"]);
    for (const [id, s] of spots(st.lighting.lights!)) {
      assert.ok(s.angle! >= 0.1 && s.angle! <= 89, id);
      assert.ok(s.penumbra! >= 0 && s.penumbra! <= 1, id);
    }
    const lights = spotMap(st.lighting.lights!);
    assert.equal(lights.studio_key.cast_shadows, true, "the key casts the only shadow");
    assert.ok(!lights.studio_fill.cast_shadows && !lights.studio_rim.cast_shadows);
    assert.ok(lights.studio_key.position[0] < 0 && lights.studio_fill.position[0] > 0, "key left, fill right");
    assert.ok(lights.studio_rim.position[2] < 0, "rim from behind");
    assert.ok(landed(lights.studio_key) > 3 * landed(lights.studio_fill), "the key dominates the fill");
    assert.equal(st.nodes.studio_cyclorama.mesh?.material, "studio_backdrop");
    assert.ok(st.materials.studio_backdrop.roughness! > 0.8, "matte paper, no hot spot");
    assert.deepEqual(st.environment.background, { solid: st.materials.studio_backdrop.color });
  }
});

test("studio scales with the subject and keeps the light on it constant", () => {
  const a = studio();
  const b = studio({ size: 2.5 });
  assert.deepEqual(b.camera.position, a.camera.position!.map((v) => +(v * 2.5).toFixed(4)));
  assert.deepEqual(b.camera.target, a.camera.target!.map((v) => +(v * 2.5).toFixed(4)));
  const la = spotMap(a.lighting.lights!);
  const lb = spotMap(b.lighting.lights!);
  for (const id of Object.keys(la)) {
    const ratio = landed(lb[id]) / landed(la[id]);
    assert.ok(Math.abs(ratio - 1) < 0.01, `${id} lands the same at any size (${ratio.toFixed(3)})`);
  }
  assert.ok(Math.abs(landed(spotMap(studio({ intensity: 2 }).lighting.lights!).studio_key) / landed(la.studio_key) - 2) < 0.01);
});

test("studio print adds contact shadows and soft penumbras", () => {
  const st = studio({ print: true, size: 2 });
  assert.equal(st.lighting.shadows?.light_size, 3);
  assert.equal(st.post.ao?.strength, 0, "no broad occlusion: it bands across the backdrop");
  assert.ok(st.post.ao!.contact_shadows! > 0);
  assert.equal(st.post.ao?.contact_length, 0.6);
});

test("studio options: colour, exposure, id and backdrop shape", () => {
  const st = studio({ tone: "black", color: "#101820", exposure: 0.5, id: "set", cyclorama: { radius: 3, segments: 4 } });
  assert.equal(st.materials.set_backdrop.color, "#101820");
  assert.equal(st.post.exposure, 0.5);
  assert.ok("set_key" in st.lighting.lights! && "set_cyclorama" in st.nodes);
});

test("studioScene fills in the stage and lets the scene win", () => {
  const product = { mesh: mesh({ sphere: { radius: 0.5 } }, { material: "preset:chrome" }) };
  const s = studioScene({
    canvas: { width: 800, height: 800 },
    camera: { position: [2, 1, 4], target: [0, 0.5, 0], fov: 25 },
    lighting: { lights: { studio_rim: { ambient: { intensity: 0 } }, accent: { ambient: { intensity: 0.1 } } } },
    post: { vignette: 0.3 },
    materials: { studio_backdrop: { color: "#ff0000" } },
    nodes: { product },
  });
  assert.deepEqual(s.canvas, { width: 800, height: 800 });
  assert.deepEqual(s.camera, { position: [2, 1, 4], target: [0, 0.5, 0], fov: 25 });
  assert.deepEqual(s.lighting?.lights?.studio_rim, { ambient: { intensity: 0 } });
  assert.ok(s.lighting?.lights?.studio_key && s.lighting.lights.accent);
  assert.equal(s.post?.vignette, 0.3);
  assert.equal(s.post?.tone_mapping, "agx");
  assert.deepEqual(s.materials?.studio_backdrop, { color: "#ff0000" });
  assert.deepEqual(Object.keys(s.nodes!), ["studio_cyclorama", "product"]);
  assert.deepEqual(studioScene({}).camera, studio().camera);
});
