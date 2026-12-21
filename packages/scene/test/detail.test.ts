import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { detailMaps, detailMaterial, detailTexture, type DetailKind } from "../src/model/index.ts";

const KINDS: DetailKind[] = ["weave", "pores", "flake", "grain", "brushed", "stone"];

/** Decode one of our RGB PNG tiles (one IDAT chunk, filter 0 on every row). */
function decode(uri: string): { n: number; px: Uint8Array } {
  const png = Buffer.from(uri.split(",")[1], "base64");
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const n = png.readUInt32BE(16);
  assert.equal(png.readUInt32BE(20), n, "square tile");
  assert.equal(png[25], 2, "RGB");
  const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  const px = new Uint8Array(n * n * 3);
  for (let y = 0; y < n; y++) {
    assert.equal(raw[y * (n * 3 + 1)], 0, "filter 0");
    px.set(raw.subarray(y * (n * 3 + 1) + 1, (y + 1) * (n * 3 + 1)), y * n * 3);
  }
  return { n, px };
}

/** Mean channel step across the wrap seam and between neighbours inside the tile, along x or y. */
function steps({ n, px }: { n: number; px: Uint8Array }, axis: "x" | "y") {
  const at = (x: number, y: number, c: number) => px[(y * n + x) * 3 + c];
  let inner = 0;
  let seam = 0;
  for (let a = 0; a < n; a++)
    for (let c = 0; c < 3; c++) {
      for (let b = 0; b < n - 1; b++) inner += Math.abs(axis === "x" ? at(b + 1, a, c) - at(b, a, c) : at(a, b + 1, c) - at(a, b, c));
      seam += Math.abs(axis === "x" ? at(0, a, c) - at(n - 1, a, c) : at(a, 0, c) - at(a, n - 1, c));
    }
  return { inner: inner / (n - 1), seam };
}

test("every detail kind is a deterministic PNG tile that changes with its seed", () => {
  for (const kind of KINDS) {
    const a = detailTexture(kind, { size: 32 });
    assert.equal(decode(a).n, 32, kind);
    assert.equal(a, detailTexture(kind, { size: 32 }), kind);
    assert.notEqual(a, detailTexture(kind, { size: 32, seed: 2 }), kind);
    assert.equal(decode(detailTexture(kind, { size: 3 })).n, 8, `${kind}: tiles are at least 8 px`);
  }
});

test("the original detail kinds render byte for byte as before", () => {
  const pins: Record<string, [string, string]> = {
    weave: ["f56b7340c9ee0e42", "e92f4cc604ae8215"],
    pores: ["7eead51937f9d5bc", "f6182f5ffcad18b2"],
    flake: ["8acbb1028fb9f07f", "11f876f5644e6408"],
    grain: ["dfd0f8a9c07f6280", "96d12d25bd7234b8"],
  };
  const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
  for (const [kind, [plain, tuned]] of Object.entries(pins)) {
    assert.equal(sha(detailTexture(kind as DetailKind, { size: 32 })), plain, kind);
    assert.equal(sha(detailTexture(kind as DetailKind, { size: 48, strength: 0.8, seed: 7 })), tuned, kind);
  }
});

test("colour, normal and roughness tiles wrap without a seam", () => {
  for (const kind of ["brushed", "stone"] as const) {
    const maps = detailMaps(kind, { size: 64 });
    for (const [name, uri] of Object.entries(maps)) {
      const tile = decode(uri);
      for (const axis of ["x", "y"] as const) {
        const { inner, seam } = steps(tile, axis);
        assert.ok(seam <= inner * 1.5 + 32, `${kind} ${name} ${axis}: seam ${seam} vs ${inner.toFixed(0)} between neighbours`);
      }
    }
  }
});

test("brushed grain runs along U and stone has no direction", () => {
  const grain = (kind: DetailKind) => {
    const tile = decode(detailMaps(kind, { size: 64, strength: 1 }).color);
    return steps(tile, "y").inner / steps(tile, "x").inner;
  };
  assert.ok(grain("brushed") > 2.5, `brushed changes faster across its lines than along them (${grain("brushed").toFixed(2)})`);
  assert.ok(Math.abs(grain("stone") - 1) < 0.35, `stone is isotropic (${grain("stone").toFixed(2)})`);
});

test("normal tiles point out of the surface and roughness tiles keep metalness", () => {
  for (const kind of KINDS) {
    const { normal, roughness } = detailMaps(kind, { size: 32, strength: 1 });
    const nrm = decode(normal).px;
    for (let i = 0; i < nrm.length; i += 3) {
      const [x, y, z] = [nrm[i], nrm[i + 1], nrm[i + 2]].map((v) => v / 127.5 - 1);
      assert.ok(z > 0.2, `${kind}: normal z ${z}`);
      assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 0.03, `${kind}: unit normal`);
    }
    const mr = decode(roughness).px;
    for (let i = 0; i < mr.length; i += 3) {
      assert.equal(mr[i], 255);
      assert.equal(mr[i + 2], 255, `${kind}: blue keeps the material's metalness`);
    }
  }
  const flat = decode(detailMaps("stone", { size: 16, strength: 0 }).normal).px;
  assert.ok(flat.every((v, i) => (i % 3 === 2 ? v === 255 : v === 128)), "strength 0 is a flat normal map");
});

test("detailMaterial wires three tiles into a material within the validator's ranges", () => {
  for (const kind of KINDS) {
    const { textures, material } = detailMaterial(kind, { size: 16 });
    assert.deepEqual(Object.keys(textures), [`${kind}_color`, `${kind}_normal`, `${kind}_rough`]);
    for (const t of Object.values(textures)) assert.ok(String(t.src).startsWith("data:image/png;base64,"));
    assert.equal(material.map?.texture, `${kind}_color`);
    assert.equal(material.normal_map?.texture, `${kind}_normal`);
    assert.equal(material.metallic_roughness_map?.texture, `${kind}_rough`);
    for (const v of [material.roughness, material.metalness]) assert.ok(v !== undefined && v !== null && v >= 0 && v <= 1, kind);
    assert.ok(material.normal_scale !== undefined && material.normal_scale !== null && material.normal_scale >= 0 && material.normal_scale <= 10);
  }
  const shell = detailMaterial("brushed", { id: "shell", color: "#2d4f7c", repeat: [2, 8], rotation: 90, normalScale: 0.5, roughness: 0.3 });
  assert.deepEqual(Object.keys(shell.textures), ["shell_color", "shell_normal", "shell_rough"]);
  assert.deepEqual(shell.material.map, { texture: "shell_color", repeat: [2, 8], rotation: 90 });
  assert.deepEqual(shell.material.normal_map, { texture: "shell_normal", repeat: [2, 8], rotation: 90 });
  assert.equal(shell.material.color, "#2d4f7c");
  assert.equal(shell.material.roughness, 0.3);
  assert.equal(shell.material.metalness, 1);
  assert.equal(shell.material.normal_scale, 0.5);
  assert.deepEqual(JSON.parse(JSON.stringify(shell)), shell);
});
