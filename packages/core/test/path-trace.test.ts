// Needs the path-trace wasm bundle (scripts/build-wasm.sh path-trace).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { renderPathTraced, renderPathTracedPng } from "../src/path-trace.ts";

const scene = {
  canvas: { width: 40, height: 24 },
  camera: { position: [0, 1, 4], target: [0, 0.5, 0], fov: 45 },
  environment: { background: { solid: "#e0e8f0" } },
  materials: {
    clay: { preset: "matte_clay", color: "#c06040" },
    floor: { color: "#d0d8e0" },
  },
  nodes: {
    orb: { transform: { position: [0, 0.6, 0] }, mesh: { geometry: { sphere: { radius: 0.6 } }, material: "clay" } },
    floor: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [8, 8] } }, material: "floor" } },
  },
};

const pixel = (img: { width: number; data: Uint8Array }, x: number, y: number) =>
  Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

test("renders a small scene to opaque RGBA pixels", async () => {
  const img = await renderPathTraced(scene, { width: 48, height: 32, samples: 4, bounces: 3 });
  assert.equal(img.width, 48);
  assert.equal(img.height, 32);
  assert.equal(img.data.length, 48 * 32 * 4);
  for (let i = 3; i < img.data.length; i += 4) assert.equal(img.data[i], 255);
  const sky = pixel(img, 24, 0);
  const [r, g, b] = pixel(img, 24, 15);
  assert.notDeepEqual([r, g, b, 255], sky, "the orb covers the centre");
  assert.ok(r > b, `the clay orb reads warm, got ${r},${g},${b}`);
});

test("the PNG decodes to the same pixels", async () => {
  const opts = { width: 20, height: 12, samples: 2, bounces: 2 };
  const png = await renderPathTracedPng(scene, opts);
  assert.deepEqual(Array.from(png.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const decoded = PNG.sync.read(Buffer.from(png));
  const img = await renderPathTraced(JSON.stringify(scene), opts);
  assert.equal(decoded.width, 20);
  assert.equal(decoded.height, 12);
  assert.deepEqual(new Uint8Array(decoded.data), img.data);
});

test("same scene and options, same pixels", async () => {
  const opts = { width: 24, height: 16, samples: 3, bounces: 4 };
  assert.deepEqual((await renderPathTraced(scene, opts)).data, (await renderPathTraced(scene, opts)).data);
});

test("size defaults to the scene canvas", async () => {
  const img = await renderPathTraced(scene, { samples: 1, bounces: 1 });
  assert.equal(img.width, 40);
  assert.equal(img.height, 24);
});

test("the camera override replaces only the fields it sets", async () => {
  const opts = { width: 16, height: 16, samples: 1, bounces: 2 };
  const up = await renderPathTraced(scene, { ...opts, camera: { target: [0, 10, 4] } });
  const first = pixel(up, 0, 0);
  for (let i = 0; i < up.data.length; i += 4) assert.deepEqual(Array.from(up.data.subarray(i, i + 4)), first);
  const same = await renderPathTraced(scene, { ...opts, camera: {} });
  assert.deepEqual(same.data, (await renderPathTraced(scene, opts)).data);
});

test("bad scenes and options reject with a reason", async () => {
  await assert.rejects(
    renderPathTraced({ nodes: { a: { mesh: { geometry: { spher: {} } } } } }, { width: 8, height: 8 }),
    (e: Error) => /\/nodes\/a/.test(e.message) && /fix:/.test(e.message),
  );
  await assert.rejects(renderPathTraced("{", { width: 8, height: 8 }), /invalid_json/);
  await assert.rejects(renderPathTraced(scene, { samples: 0 }), RangeError);
  await assert.rejects(renderPathTraced(scene, { width: 1.5 }), RangeError);
  await assert.rejects(renderPathTraced(scene, { width: 8, height: 8, bounces: 65 }), /bounces/);
  await assert.rejects(renderPathTraced(scene, { width: 8, height: 8, camera: { fov: 200 } }), /fov/);
});
