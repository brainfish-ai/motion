import { test } from "node:test";
import assert from "node:assert/strict";
import { box, detailTexture, gltfNodes, quat, readGltf, skinWeights, toGlb, toMesh } from "../src/model/index.ts";
import { ART, artLights, directedShots, directorDuration, grassField, grassMesh, humanoid, partNodes, partSplatMesh, poses, sedan, sunDirection, treeStand, withUv } from "../src/kits/index.ts";

const bytesOf = (uri: string) => new Uint8Array(Buffer.from(uri.split(",")[1], "base64"));

test("detailTexture is a valid PNG tile and is deterministic", () => {
  for (const kind of ["weave", "pores", "flake", "grain"] as const) {
    const a = detailTexture(kind, { size: 32 });
    assert.ok(a.startsWith("data:image/png;base64,"));
    const png = bytesOf(a);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(new DataView(png.buffer, png.byteOffset).getUint32(16), 32);
    assert.equal(a, detailTexture(kind, { size: 32 }));
  }
});

test("readGltf reads parts, PBR factors and embedded textures from a GLB", () => {
  const glb = toGlb([{ name: "crate", mesh: toMesh(box([1, 1, 1])) }]);
  const imp = readGltf(glb, { src: "crate.glb" });
  assert.deepEqual(imp.parts, [{ name: "crate" }]);
  const nodes = gltfNodes(imp, { id: "c", fallback: "grey" });
  assert.deepEqual(nodes.c_crate.mesh, { geometry: { model: { src: "crate.glb", mesh: "crate" } }, material: "grey" });

  const gltf = {
    asset: { version: "2.0" },
    materials: [{ name: "Red Paint", pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0.5, roughnessFactor: 0.25 }, emissiveFactor: [0, 1, 0] }],
    meshes: [{ name: "Door", primitives: [{ material: 0 }] }],
  };
  const m = readGltf(new TextEncoder().encode(JSON.stringify(gltf)));
  assert.deepEqual(m.parts, [{ name: "Door", material: "Red_Paint" }]);
  assert.equal(m.materials.Red_Paint.color, "#ff0000");
  assert.equal(m.materials.Red_Paint.metalness, 0.5);
  assert.equal(m.materials.Red_Paint.emissive, "#00ff00");
});

test("readGltf lists morph target names per part, falling back to indices", () => {
  const gltf = {
    asset: { version: "2.0" },
    meshes: [
      { name: "Face", extras: { targetNames: ["smile", "blink"] }, primitives: [{ targets: [{}, {}] }] },
      { name: "Jaw", primitives: [{ targets: [{}] }] },
      { name: "Hat", primitives: [{}] },
    ],
  };
  const m = readGltf(new TextEncoder().encode(JSON.stringify(gltf)));
  assert.deepEqual(m.parts, [
    { name: "Face", morphTargets: ["smile", "blink"] },
    { name: "Jaw", morphTargets: ["0"] },
    { name: "Hat" },
  ]);
});

test("toGlb writes named morph targets as offsets and clips that key their weights", () => {
  const base = toMesh(box([1, 1, 1]));
  const tall = { name: "tall", positions: base.positions.map((v, i) => (i % 3 === 1 ? v * 2 : v)) };
  const glb = toGlb([{ name: "crate", mesh: base, targets: [tall], weights: [0.25] }], {
    quantize: false,
    clips: [{ name: "grow", times: [0, 1], weights: { crate: [[0], [1]] } }],
  });
  const len = new DataView(glb.buffer).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + len)));
  const mesh = json.meshes[0];
  assert.deepEqual(mesh.extras.targetNames, ["tall"]);
  assert.deepEqual(mesh.weights, [0.25]);
  const target = json.accessors[mesh.primitives[0].targets[0].POSITION];
  assert.equal(target.count, base.positions.length / 3);
  assert.equal(target.max[1], 0.5, "the top moves up by its own height");
  assert.equal(target.max[0], 0);
  assert.equal(json.animations[0].channels[0].target.path, "weights");
  assert.equal(json.accessors[json.animations[0].samplers[0].output].count, 2);
  assert.deepEqual(readGltf(glb).parts, [{ name: "crate", morphTargets: ["tall"] }]);
  assert.throws(() => toGlb([{ name: "crate", mesh: base, targets: [{ name: "bad", positions: new Float32Array(3) }] }]), /morph target bad/);
  assert.throws(() => toGlb([{ name: "crate", mesh: base }], { clips: [{ name: "c", times: [0], weights: { crate: [[1]] } }] }), /not a part with morph targets/);
});

test("toGlb writes a skinned part, its skeleton and clips that key joints", () => {
  const skeleton = [
    { name: "root", offset: [0, 0, 0] as [number, number, number] },
    { name: "upper", parent: "root", offset: [0, 1, 0] as [number, number, number] },
    { name: "lower", parent: "upper", offset: [0, 1, 0] as [number, number, number] },
    { name: "tip", parent: "lower", offset: [0, 1, 0] as [number, number, number] },
  ];
  // A 1 x 3 x 1 bar: the bottom follows `root`, the top `lower`.
  const bar = toMesh(box([0.5, 3, 0.5], { div: [1, 6, 1], center: [0, 1.5, 0] }));
  const skin = skinWeights(bar, skeleton, ["root", "upper", "lower"], 0.1);
  const n = bar.positions.length / 3;
  for (let v = 0; v < n; v++) {
    const sum = skin.weights.slice(v * 4, v * 4 + 4).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6);
    const y = bar.positions[v * 3 + 1];
    if (y > 2.4) assert.equal(skin.joints[v * 4], 2, "the top follows the last bone");
    if (y < 0.6) assert.equal(skin.joints[v * 4], 0, "the bottom follows the root");
  }
  const bend = { name: "bend", times: [0, 1], joints: { upper: { rotation: [quat([0, 0, 0]), quat([0, 0, 90])] } } };
  for (const quantize of [true, false]) {
    const glb = toGlb([{ name: "bar", mesh: bar, skin }], { quantize, skeleton, clips: [bend] });
    const len = new DataView(glb.buffer).getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + len)));
    assert.equal(json.nodes[0].skin, 0);
    assert.equal(json.nodes[0].translation, undefined, "a skinned mesh's node has no transform");
    assert.deepEqual(json.skins[0].joints, [1, 2, 3, 4]);
    assert.deepEqual(json.nodes[2].children, [3]);
    assert.deepEqual(json.scenes[0].nodes, [0, 1]);
    const attrs = json.meshes[0].primitives[0].attributes;
    assert.equal(json.accessors[attrs.JOINTS_0].type, "VEC4");
    assert.equal(json.accessors[attrs.WEIGHTS_0].componentType, quantize ? 5121 : 5126);
    assert.equal(json.accessors[json.skins[0].inverseBindMatrices].count, 4);
    assert.deepEqual(json.animations[0].channels[0].target, { node: 2, path: "rotation" });
  }
  const q = quat([0, 0, 90]);
  assert.ok(Math.abs(q[2] - Math.SQRT1_2) < 1e-6 && Math.abs(q[3] - Math.SQRT1_2) < 1e-6);
  assert.throws(() => toGlb([{ name: "bar", mesh: bar, skin }]), /no skeleton/);
  assert.throws(() => toGlb([{ name: "bar", mesh: bar }], { skeleton, clips: [{ name: "c", times: [0], joints: { nope: { rotation: [quat([0, 0, 0])] } } }] }), /no joint nope/);
});

function glbOf(json: object, bin: Uint8Array): Uint8Array {
  const pad = (b: Uint8Array, fill: number) => { const out = new Uint8Array(Math.ceil(b.length / 4) * 4).fill(fill); out.set(b); return out; };
  const j = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const b = pad(bin, 0);
  const out = new Uint8Array(12 + 8 + j.length + 8 + b.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, j.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(j, 20);
  dv.setUint32(20 + j.length, b.length, true); dv.setUint32(24 + j.length, 0x004e4942, true); out.set(b, 28 + j.length);
  return out;
}

test("readGltf maps alpha modes, double-sided, emissive and occlusion maps, and shares embedded images", () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 5, 6]);
  const bin = new Uint8Array(16);
  bin.set(png, 0);
  const gltf = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 16 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 12 }],
    images: [{ name: "leaves.png", mimeType: "image/png", bufferView: 0 }, { uri: `data:image/jpeg;base64,${Buffer.from(jpg).toString("base64")}` }],
    textures: [{ source: 0 }, { source: 1 }, { source: 0 }],
    materials: [
      { name: "leaf", alphaMode: "MASK", alphaCutoff: 0.37, doubleSided: true, occlusionTexture: { index: 1, texCoord: 1 }, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } },
      { name: "glass", alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.25], baseColorTexture: { index: 2 }, metallicRoughnessTexture: { index: 1, texCoord: 1 } } },
      { name: "neon", emissiveFactor: [1, 0.5, 0], emissiveTexture: { index: 1, extensions: { KHR_texture_transform: { scale: [2, 2], offset: [0.5, 0], rotation: Math.PI / 2 } } }, normalTexture: { index: 1, scale: 0.5 }, extensions: { KHR_materials_emissive_strength: { emissiveStrength: 4 } } },
      { name: "card", alphaMode: "MASK" },
    ],
    meshes: [{ name: "tree", primitives: [{ material: 0 }, { material: 3 }] }],
  };
  const imp = readGltf(glbOf(gltf, bin), { src: "t.glb" });
  // Both textures pointing at leaves.png share one scene texture.
  assert.deepEqual(Object.keys(imp.textures).sort(), ["image1", "leaves"]);
  assert.equal(imp.textures.leaves.src, `data:image/png;base64,${Buffer.from(png).toString("base64")}`);
  assert.match(imp.textures.image1.src, /^data:image\/jpeg;base64,/);
  const { leaf, glass, neon, card } = imp.materials;
  assert.equal(leaf.alpha_cutoff, 0.37);
  assert.equal(leaf.double_sided, true);
  assert.deepEqual(leaf.map, { texture: "leaves" });
  assert.deepEqual(leaf.occlusion_map, { texture: "image1" });
  assert.equal(leaf.opacity, undefined);
  assert.equal(glass.opacity, 0.25);
  assert.equal(glass.alpha_cutoff, undefined);
  assert.deepEqual(glass.map, { texture: "leaves" });
  assert.equal(neon.emissive, "#ffbc00");
  assert.equal(neon.emissive_intensity, 4);
  assert.deepEqual(neon.emissive_map, { texture: "image1", repeat: [2, 2], offset: [0.5, 0], rotation: -90 });
  assert.deepEqual(neon.normal_map, { texture: "image1" });
  assert.equal(neon.normal_scale, 0.5);
  assert.deepEqual(glass.metallic_roughness_map, { texture: "image1" });
  assert.equal(leaf.normal_map, undefined);
  assert.equal(card.alpha_cutoff, 0.5);
  assert.deepEqual(imp.parts, [{ name: "tree", material: "leaf" }]);
  assert.deepEqual(imp.skipped, ["glass: metallicRoughnessTexture.texCoord 1 (read with TEXCOORD_0)", "tree: 2 materials on one mesh (shaded with the first)"]);
});

test("readGltf maps KHR material extensions: clearcoat, transmission, ior, sheen, specular", () => {
  const gltf = {
    asset: { version: "2.0" },
    materials: [
      { name: "velvet", extensions: { KHR_materials_sheen: { sheenColorFactor: [0.5, 0.25, 0], sheenRoughnessFactor: 0.7, sheenColorTexture: { index: 0 } } } },
      { name: "glass", extensions: { KHR_materials_transmission: { transmissionFactor: 1 }, KHR_materials_ior: { ior: 1.33 }, KHR_materials_volume: { thicknessFactor: 1 } } },
      { name: "lacquer", extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.2 }, KHR_materials_specular: { specularFactor: 0.5, specularColorFactor: [1, 0, 0] } } },
      { name: "film", extensions: { KHR_materials_iridescence: { iridescenceFactor: 0.8 }, KHR_materials_unlit: {}, KHR_materials_ior: { ior: 0 } } },
    ],
  };
  const { materials: m, skipped } = readGltf(new TextEncoder().encode(JSON.stringify(gltf)));
  assert.equal(m.velvet.sheen, 0.5);
  assert.equal(m.velvet.sheen_color, "#ffbc00");
  assert.equal(m.velvet.sheen_roughness, 0.7);
  assert.equal(m.glass.transmission, 1);
  assert.equal(m.glass.ior, 1.33);
  assert.equal(m.lacquer.clearcoat, 1);
  assert.equal(m.lacquer.clearcoat_roughness, 0.2);
  assert.equal(m.lacquer.specular, 0.5);
  assert.equal(m.lacquer.specular_color, "#ff0000");
  assert.equal(m.film.iridescence, 0.8);
  assert.equal(m.film.unlit, true);
  assert.equal(m.film.ior, undefined);
  assert.equal(m.velvet.specular, 1, "glTF's default specular is 1, above the scene's plain default");
  assert.deepEqual(skipped, ["velvet: KHR_materials_sheen.sheenColorTexture", "glass: KHR_materials_volume"]);
});

test("the sedan kit is a plausible car: 4.5 m long, on the ground, four wheels", () => {
  const car = sedan({ style: "sedan", detail: 24 });
  const wheel = car.parts.find((p) => p.name === "tyre");
  assert.equal(wheel?.at?.length, 4);
  const body = car.parts.find((p) => p.name === "body")!;
  const z = body.mesh.positions.filter((_, i) => i % 3 === 2);
  const y = body.mesh.positions.filter((_, i) => i % 3 === 1);
  assert.ok(Math.max(...z) - Math.min(...z) > 4.2 && Math.max(...z) - Math.min(...z) < 4.8);
  assert.ok(Math.min(...y) > 0.05 && Math.max(...y) < 1.5);
  const nodes = partNodes(car.parts, { id: "car", materials: { paint: "p" } });
  assert.ok(nodes.car_body.mesh?.material === "p" && nodes.car_tyre3);
  const s = partSplatMesh(car.parts, { paint: { color: "#888888" } });
  assert.ok(s.src.startsWith("data:model/gltf-binary;base64,"));
  assert.deepEqual(Object.keys(s.parts ?? {}), ["body", "mirrors"]);
  assert.ok(withUv(car.parts, ["paint"]).find((p) => p.name === "body")!.mesh.uvs.some((v) => v !== 0));
});

test("the humanoid kit stands at the requested height, seated is lower", () => {
  const top = (parts: ReturnType<typeof humanoid>["parts"]) => Math.max(...parts.filter((p) => p.name === "head").flatMap((p) => [...p.mesh.positions].filter((_, i) => i % 3 === 1)));
  const standing = humanoid({ height: 1.7, pose: poses.standing({}), voxel: 0.05, outfit: { top: "tee", bottom: "jeans", shoes: "sneakers", hair: "short" } });
  const seated = humanoid({ height: 1.7, pose: poses.seated({ seatHeight: 0.45 }), voxel: 0.05, outfit: { top: "tee", bottom: "jeans", shoes: "sneakers", hair: "short" } });
  assert.ok(top(standing.parts) > 1.5 && top(standing.parts) < 1.8, `${top(standing.parts)}`);
  assert.ok(top(seated.parts) < top(standing.parts) - 0.3);
  assert.ok(standing.parts.some((p) => p.role === "skin") && standing.parts.some((p) => p.role === "top"));
});

test("world-taste kits: sun direction, grass blades and tree stands", () => {
  const d = sunDirection(0, 0);
  assert.ok(Math.abs(d[0]) < 1e-6 && Math.abs(d[1]) < 1e-6 && d[2] < -0.99);
  const noon = sunDirection(90, 0);
  assert.ok(noon[1] < -0.99);
  const lit = artLights(ART.mountainValleyRide, 12);
  assert.equal("directional" in lit.lights.sun, true);
  assert.equal("hemisphere" in lit.lights.fill, true);
  const g = grassMesh({ terrain: "ground", count: 12, minY: -1 });
  assert.deepEqual(g.geometry, { blade: { width: 0.035, height: 1, segments: 4 } });
  assert.equal(g.wind, true);
  const scatter = g.instances && "on_terrain" in g.instances ? g.instances.on_terrain : undefined;
  assert.equal(scatter?.min_y, -1);
  const pineSimple = treeStand("pine", { terrain: "ground", species: "pine", count: 8, seed: 3, wind: true, detail: "simple" });
  assert.ok(pineSimple.nodes.pine_trunk.mesh && pineSimple.nodes.pine_crown.mesh);
  assert.equal(pineSimple.nodes.pine_trunk.parent, "ground");
  // Crowns intentionally omit mesh.wind — outdoor y² bend streaks leaf cards/skirts.
  assert.equal(pineSimple.nodes.pine_crown.mesh?.wind, undefined);
  const crown = pineSimple.nodes.pine_crown.mesh?.instances;
  const placed = crown && "on_terrain" in crown ? crown.on_terrain : undefined;
  assert.equal(placed?.align, false);
  const pine = treeStand("pine", { terrain: "ground", species: "pine", count: 4, seed: 3, wind: true });
  assert.ok(pine.nodes.pine_trunk.mesh && pine.nodes.pine_skirt_0.mesh && pine.nodes.pine_skirt_2.mesh);
  assert.equal(pine.nodes.pine_skirt_1.mesh?.wind, undefined);
  const birch = treeStand("birch", { terrain: "ground", species: "birch", count: 3, seed: 5 });
  assert.ok(birch.nodes.birch_canopy_0.mesh && birch.nodes.birch_canopy_2.mesh);
  const cards = treeStand("pine_lod", {
    terrain: "ground",
    species: "pine",
    count: 100,
    detail: "cards",
    lod: { near: 50, solid: 120, centers: [[0, 0]] },
    seed: 9,
    wind: true,
  });
  assert.ok(cards.nodes.pine_lod_crown_near.mesh?.geometry && "model" in cards.nodes.pine_lod_crown_near.mesh.geometry);
  assert.ok(cards.nodes.pine_lod_crown_mid.mesh);
  assert.ok(cards.nodes.pine_lod_far_skirt_0.mesh);
  assert.equal(cards.materials.pine_lod_leaf.transmission, 0.82);
  const field = grassField("meadow", { terrain: "ground", count: 900, rings: 3, seed: 2 });
  assert.equal(Object.keys(field).length, 3);
  const shots = directedShots(
    [
      { name: "a", camera: { position: [0, 1, 0], target: [0, 1, -10] }, to: { position: [1, 1, 0] } },
      { name: "b", camera: { position: [10, 4, -20], target: [0, 1, 0] } },
    ],
    { minShot: 6, maxShot: 10, seed: 11 },
  );
  assert.equal(shots.length, 2);
  assert.ok(shots[0].duration! >= 6 && shots[0].duration! <= 10);
  assert.equal(shots[0].easing, "ease_in_out_cubic");
  assert.ok(shots[0].to);
  assert.ok(directorDuration(shots) >= 12);
  const randShots = directedShots(
    [
      { name: "hero", camera: { position: [0, 1, 0], target: [0, 1, 10] } },
      { name: "wide", camera: { position: [0, 50, -100], target: [0, 1, 10] } },
      { name: "meadow", camera: { position: [5, 1, -10], target: [0, 1, 10] } },
      { name: "away", camera: { position: [10, 2, 20], target: [0, 1, -50] } },
      { name: "lake", camera: { position: [-10, 3, 10], target: [20, 2, 50] } },
    ],
    { minShot: 6, maxShot: 10, seed: 11, cuts: 6, start: "hero" },
  );
  assert.deepEqual(
    randShots.map((s) => s.name),
    ["away", "meadow", "lake", "hero", "away", "wide"],
  );
});
