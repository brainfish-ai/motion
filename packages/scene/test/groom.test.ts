import { test } from "node:test";
import assert from "node:assert/strict";
import { groomData } from "../src/kits/index.ts";

const bytes = (uri: string) => {
  const prefix = "data:application/octet-stream;base64,";
  assert.ok(uri.startsWith(prefix));
  return new DataView(new Uint8Array(Buffer.from(uri.slice(prefix.length), "base64")).buffer);
};

test("groomData writes the MHG1 layout", () => {
  const v = bytes(
    groomData([
      { points: [[0, 0, 0], [0, 0.01, 0.002]] },
      { points: [[0.001, 0, 0], [0.001, 0.01, 0], [0.001, 0.02, 0]], radii: [0.00005, 0.00003], melanin: 0.3 },
    ]),
  );
  assert.equal(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)), "MHG1");
  const u = (i: number) => v.getUint32(i * 4, true);
  const f = (i: number) => v.getFloat32(i * 4, true);
  assert.deepEqual([u(1), u(2), u(3)], [2, 5, 3]);
  assert.deepEqual([u(4), u(5)], [2, 3]);
  // Points from word 6, then a radius per point (the first strand has none: 0), then melanins.
  assert.ok(Math.abs(f(6 + 4) - 0.01) < 1e-7);
  assert.ok(Math.abs(f(6 + 15 + 2) - 0.00005) < 1e-9);
  assert.ok(Math.abs(f(6 + 15 + 4) - 0.00003) < 1e-9);
  assert.equal(f(6 + 15 + 5), -1);
  assert.ok(Math.abs(f(6 + 15 + 6) - 0.3) < 1e-7);
  assert.equal(v.byteLength, (6 + 15 + 5 + 2) * 4);
});

test("groomData leaves out what no strand sets", () => {
  const v = bytes(groomData([{ points: [[0, 0, 0], [0, 0.01, 0]] }]));
  assert.equal(v.getUint32(12, true), 0);
  assert.equal(v.byteLength, (5 + 6) * 4);
});
