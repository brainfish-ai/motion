import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync, inflateSync } from "node:zlib";
import { skinMaps, type Rgba, type SkinHead } from "../src/kits/index.ts";
import { pngRgba } from "../src/model/index.ts";

/**
 * A ball of a head (9 cm, +Y up, facing +Z) with lips the pucker pushes out, a forehead the brow
 * raise squashes, lids that blink over two eyeballs, and teeth and a tongue behind the lips.
 */
function testHead(): SkinHead {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const shapes: Record<string, number[]> = { mouthPucker: [], browInnerUp: [], eyeBlinkLeft: [], eyeBlinkRight: [], tongueOut: [] };
  const push = (p: number[], t: number[], moves: Record<string, number[]> = {}) => {
    pos.push(...p);
    uv.push(...t);
    for (const k of Object.keys(shapes)) shapes[k].push(...(moves[k] ?? [0, 0, 0]));
  };
  const R = 0.09;
  const lon = 64;
  const lat = 32;
  for (let j = 0; j <= lat; j++)
    for (let i = 0; i <= lon; i++) {
      const th = (j / lat) * Math.PI;
      const ph = (i / lon) * 2 * Math.PI;
      const p = [R * Math.sin(th) * Math.sin(ph), R * Math.cos(th), R * Math.sin(th) * Math.cos(ph)];
      const m: Record<string, number[]> = {};
      const g = (c: number[], s: number) => Math.exp(-((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2) / (s * s));
      const lip = g([0, -0.04, 0.08], 0.012);
      m.mouthPucker = [0, 0, 0.01 * lip];
      if (p[2] > 0.03 && p[1] > 0.035 && p[1] < 0.075) m.browInnerUp = [0, 0.008 * (0.075 - p[1]) / 0.04, 0];
      m.eyeBlinkLeft = [0, -0.006 * g([0.03, 0.02, 0.08], 0.008), 0];
      m.eyeBlinkRight = [0, -0.006 * g([-0.03, 0.02, 0.08], 0.008), 0];
      // The ball's UVs fill the top 0.8 of the map; the small parts sit below.
      push(p, [i / lon, (j / lat) * 0.8], m);
    }
  for (let j = 0; j < lat; j++)
    for (let i = 0; i < lon; i++) {
      const a = j * (lon + 1) + i;
      idx.push(a, a + lon + 1, a + 1, a + 1, a + lon + 1, a + lon + 2);
    }
  const quad = (c: number[], w: number, h: number, u0: number, moves: Record<string, number[]> = {}) => {
    const base = pos.length / 3;
    for (const [dx, dy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ])
      push([c[0] + dx * w, c[1] + dy * h, c[2]], [u0 + (dx + 1) * 0.04, 0.85 + (1 - dy) * 0.04], moves);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  quad([0, -0.04, 0.075], 0.015, 0.004, 0.05);
  quad([0, -0.045, 0.06], 0.012, 0.006, 0.2, { tongueOut: [0, 0, 0.01] });
  quad([0.03, 0.02, 0.085], 0.006, 0.006, 0.35);
  quad([-0.03, 0.02, 0.085], 0.006, 0.006, 0.35);
  const targets = Object.fromEntries(Object.entries(shapes).map(([k, v]) => [k, Float32Array.from(v)]));
  return { positions: Float32Array.from(pos), uvs: Float32Array.from(uv), indices: Uint32Array.from(idx), targets };
}

/** Skin-toned colour map with redder lips and white teeth, at the test head's UVs. */
function colorMap(head: SkinHead, size: number): Rgba {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([200, 150, 125, 255], i * 4);
  const paint = (u0: number, v0: number, u1: number, v1: number, rgb: number[]) => {
    for (let y = Math.floor(v0 * size); y < v1 * size; y++) for (let x = Math.floor(u0 * size); x < u1 * size; x++) data.set([...rgb, 255], (y * size + x) * 4);
  };
  // Lips: around the front (u 0) at 0.04 m below centre, about 2 cm wide.
  const v = (Math.acos(-0.04 / 0.09) / Math.PI) * 0.8;
  paint(0, v - 0.025, 0.05, v + 0.025, [205, 95, 95]);
  paint(0.95, v - 0.025, 1, v + 0.025, [205, 95, 95]);
  paint(0.05, 0.85, 0.13, 0.93, [180, 170, 150]);
  paint(0.2, 0.85, 0.28, 0.93, [60, 30, 30]);
  void head;
  return { width: size, height: size, data };
}

const at = (img: Rgba, u: number, v: number, c: number) => img.data[(Math.floor(v * img.height) * img.width + Math.floor(u * img.width)) * 4 + c] / 255;
const lipV = (Math.acos(-0.04 / 0.09) / Math.PI) * 0.8;

test("skinMaps finds the lips, the oily forehead, the teeth and the mouth's depth", () => {
  const head = testHead();
  const m = skinMaps(head, { size: 128, color: colorMap(head, 128) });
  assert.equal(m.found.teeth, 1);
  assert.equal(m.found.tongue, 1);
  assert.equal(m.found.eyes.length, 2);
  // Lips at the front, none at the back or on the cheeks.
  assert.ok(at(m.regions, 0.005, lipV, 0) > 0.8, `lips ${at(m.regions, 0.005, lipV, 0)}`);
  assert.ok(at(m.regions, 0.5, lipV, 0) < 0.05);
  assert.ok(at(m.regions, 0.12, lipV, 0) < 0.05);
  // The forehead is oily, the cheek matte.
  const fore = (Math.acos(0.06 / 0.09) / Math.PI) * 0.8;
  assert.ok(at(m.regions, 0.005, fore, 1) > 0.6, `forehead oil ${at(m.regions, 0.005, fore, 1)}`);
  assert.ok(at(m.regions, 0.18, lipV - 0.06, 1) < 0.2);
  // Teeth are enamel and inside the mouth; the tongue is deeper; skin is not inside.
  assert.equal(at(m.regions, 0.09, 0.89, 2), 1);
  const teeth = at(m.regions, 0.09, 0.89, 3);
  const tongue = at(m.regions, 0.24, 0.89, 3);
  assert.ok(teeth > 0.1 && tongue > teeth, `depth teeth ${teeth} tongue ${tongue}`);
  assert.ok(at(m.regions, 0.5, 0.4, 3) === 0);
  // Eyes don't scatter light and have no pores; skin does.
  assert.equal(at(m.shape, 0.39, 0.89, 2), 0);
  assert.equal(at(m.shape, 0.39, 0.89, 3), 0);
  assert.ok(at(m.shape, 0.5, 0.4, 2) === 1);
  // A 9 cm ball is thick everywhere and gently curved (1/9 of a 1 cm radius).
  assert.ok(at(m.shape, 0.5, 0.4, 0) > 0.95);
  assert.ok(Math.abs(at(m.shape, 0.5, 0.4, 1) - 1 / 9) < 0.03, `curvature ${at(m.shape, 0.5, 0.4, 1)}`);
  // The teeth are repainted white, the tongue pink.
  const c = m.color!;
  assert.ok(at(c, 0.09, 0.89, 0) > 0.8 && at(c, 0.09, 0.89, 2) > 0.7);
  assert.ok(at(c, 0.24, 0.89, 0) > at(c, 0.24, 0.89, 1) * 1.5);
  // The mouth runs along +U.
  assert.ok(Math.abs(m.lips.angle) < 5, `angle ${m.lips.angle}`);
});

test("skinMaps puts forehead creases where the brow raise squashes the skin, and nowhere else", () => {
  const n = 256;
  const m = skinMaps(testHead(), { size: n });
  const fore = (Math.acos(0.055 / 0.09) / Math.PI) * 0.8;
  assert.ok(at(m.mask, 0.01, fore, 0) > 0.5, `mask ${at(m.mask, 0.01, fore, 0)}`);
  assert.equal(at(m.mask, 0.5, 0.4, 0), 0);
  // Along the forehead the normals tilt up and down (creases); at the back they stay flat.
  let tilt = 0;
  for (let y = Math.floor((fore - 0.06) * n); y < (fore + 0.06) * n; y++) tilt = Math.max(tilt, Math.abs(m.wrinkles.data[(y * n + 1) * 4 + 1] - 128));
  assert.ok(tilt > 12, `crease tilt ${tilt}`);
  const back = m.wrinkles.data.subarray((Math.floor(0.4 * n) * n + n / 2) * 4, (Math.floor(0.4 * n) * n + n / 2) * 4 + 3);
  assert.deepEqual([...back], [128, 128, 255]);
});

test("skinMaps is deterministic and its maps encode as RGBA PNGs", () => {
  const a = skinMaps(testHead(), { size: 64 });
  const b = skinMaps(testHead(), { size: 64 });
  assert.deepEqual(a.regions.data, b.regions.data);
  assert.deepEqual(a.wrinkles.data, b.wrinkles.data);
  for (const deflate of [undefined, (r: Uint8Array) => new Uint8Array(deflateSync(r))]) {
    const png = pngRgba(64, 64, a.shape.data, deflate);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const dv = new DataView(png.buffer, png.byteOffset);
    assert.equal(dv.getUint32(16), 64);
    assert.equal(png[25], 6);
    const idat = png.subarray(41, 41 + dv.getUint32(33));
    const raw = inflateSync(idat);
    assert.equal(raw.length, (64 * 4 + 1) * 64);
    assert.deepEqual([...raw.subarray(1, 5)], [...a.shape.data.subarray(0, 4)]);
  }
});
