// Mesh mode: a generated GLB becomes a model node with its base colour
// mapped, the GLB reader splits the texture out, and imageToMesh runs a
// configured command backend end to end (a fake one, no GPU or network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { meshModel, meshScene, referenceCamera, BACKDROP } from "../src/index.ts";
import { extractBaseColor, imageToMesh, parseGlb } from "../src/node.ts";
// @ts-expect-error plain JS fixture
import { tinyGlb } from "./fixtures/tiny-glb.mjs";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const fake = fileURLToPath(new URL("fixtures/fake-img2mesh.mjs", import.meta.url));

test("meshModel maps the base colour through scene textures; meshScene frames it like propScene", () => {
  const m = meshModel({ src: "fox.glb", texture: "fox.basecolor.png", fit: 2.2, name: "fox", rotation: [0, 20, 0] });
  assert.deepEqual(m.textures, { fox_base: { src: "fox.basecolor.png" } });
  assert.deepEqual(m.materials.fox, { roughness: 0.75, metalness: 0, map: { texture: "fox_base" } });
  assert.deepEqual(m.nodes.fox.mesh, { geometry: { model: { src: "fox.glb", fit: 2.2 } }, material: "fox", cast_shadows: true, receive_shadows: true });
  assert.deepEqual(m.nodes.fox.transform, { rotation: [0, 20, 0] });
  const plain = meshModel({ src: "a.glb" });
  assert.deepEqual(plain.textures, {});
  assert.equal(plain.materials.subject.color, "#b0b0b0");
  const s = meshScene({ reference: { width: 800, height: 600 }, camera: referenceCamera({ distance: 6 }), model: m });
  assert.deepEqual(s.canvas, { width: 800, height: 600, fps: 30 });
  assert.deepEqual(s.environment, { background: { solid: BACKDROP } });
  assert.deepEqual(s.post, { vignette: 0, bloom: 0 });
  assert.ok(s.nodes?.fox && s.textures?.fox_base && s.materials?.fox);
});

test("parseGlb reads a GLB and rejects anything else; extractBaseColor splits the texture out", async () => {
  const dir = await mkdtemp(join(tmpdir(), "img2mesh-"));
  try {
    const glb = tinyGlb(PNG);
    assert.equal(parseGlb(glb).json.meshes?.[0].name, "subject");
    assert.throws(() => parseGlb(new TextEncoder().encode("<html>not a model</html>")), /not a GLB/);
    const path = join(dir, "fox.glb");
    await writeFile(path, glb);
    const tex = await extractBaseColor(path);
    assert.equal(tex, join(dir, "fox.basecolor.png"));
    assert.deepEqual(new Uint8Array(await readFile(tex!)), PNG);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("imageToMesh runs a command backend, checks the GLB and writes its texture", async () => {
  const dir = await mkdtemp(join(tmpdir(), "img2mesh-"));
  try {
    const img = join(dir, "ref.png");
    await writeFile(img, PNG);
    const r = await imageToMesh(img, join(dir, "out", "ref.glb"), { command: `${process.execPath} ${fake}` });
    assert.equal(r.backend, "command");
    assert.ok(r.bytes > 100);
    assert.equal(r.texture, join(dir, "out", "ref.basecolor.png"));
    await assert.rejects(imageToMesh(img, join(dir, "x.glb"), { command: `${process.execPath} -e process.exit(3)` }), /image-to-3D command failed/);
    const saved = { cmd: process.env.MOTION_IMG2MESH_CMD, url: process.env.MOTION_IMG2MESH_URL };
    delete process.env.MOTION_IMG2MESH_CMD;
    delete process.env.MOTION_IMG2MESH_URL;
    await assert.rejects(imageToMesh(img, join(dir, "y.glb")), /no image-to-3D backend/);
    Object.assign(process.env, Object.fromEntries(Object.entries({ MOTION_IMG2MESH_CMD: saved.cmd, MOTION_IMG2MESH_URL: saved.url }).filter(([, v]) => v !== undefined)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
