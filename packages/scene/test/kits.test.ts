import { test } from "node:test";
import assert from "node:assert/strict";
import { box, detailTexture, gltfNodes, readGltf, toGlb, toMesh } from "../src/model/index.ts";
import { humanoid, partNodes, partSplatMesh, poses, sedan, withUv } from "../src/kits/index.ts";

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
