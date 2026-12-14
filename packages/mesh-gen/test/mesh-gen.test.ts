import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildGlbParts,
  curlingSplashRibbon,
  drapedCloth,
  facetedArmorTorso,
  facetedKnightHelm,
  facetedRoastTurkey,
  fracturedRidge,
  gothicArchFrame,
  irregularPuddle,
  latheVessel,
  lobedCrown,
  MAX_GLB_BYTES_PER_ASSET,
  mechanicalWheel,
  roundedBoxVehicle,
  scallopedCanopy,
  sculptedCatEar,
  sculptedCatHead,
  sculptedFist,
  sculptedHand,
  sculptedHead,
  sculptedPuffinBeak,
  sculptedPuffinBody,
  sculptedStrongmanArm,
  sculptedStrongmanTorso,
  taperedLimb,
  windsweptPine,
} from "../src/index.ts";

test("procedural builders produce non-empty valid geometry and deterministic quantized .glb bytes", () => {
  const tram = roundedBoxVehicle();
  const umb = scallopedCanopy();
  const wheel = mechanicalWheel();
  const pine = windsweptPine(473);
  const cup = latheVessel(
    [
      [0.42, 0.0],
      [0.56, 0.18],
      [0.72, 0.55],
      [0.78, 0.92],
    ],
    0.055,
    24,
  );

  const specs = [
    { name: "limb", poly: taperedLimb([[0, 0, 0], [0.4, 0.5, 0.1], [0.9, 0.8, 0]], [0.16, 0.13, 0.08]) },
    { name: "head", poly: sculptedHead({ jawWidth: 1.1 }) },
    { name: "armor", poly: facetedArmorTorso(), crease: 25 },
    { name: "helm", poly: facetedKnightHelm(), crease: 25 },
    { name: "hand", poly: sculptedHand() },
    { name: "puffin", poly: sculptedPuffinBody() },
    { name: "beak", poly: sculptedPuffinBeak(), crease: 30 },
    { name: "strongman_torso", poly: sculptedStrongmanTorso() },
    { name: "strongman_arm", poly: sculptedStrongmanArm() },
    { name: "fist", poly: sculptedFist() },
    { name: "turkey", poly: facetedRoastTurkey(), crease: 0 },
    { name: "cat_head", poly: sculptedCatHead() },
    { name: "cat_ear", poly: sculptedCatEar(1) },
    { name: "tram_lower", poly: tram.lowerBody, crease: 35 },
    { name: "tram_upper", poly: tram.upperFrame, crease: 35 },
    { name: "tram_roof", poly: tram.roofDome, crease: 55 },
    { name: "tram_panto", poly: tram.pantograph, crease: 30 },
    { name: "canopy", poly: umb.canopy, crease: 45 },
    { name: "wheel", poly: wheel.wheel, crease: 35 },
    { name: "gothic", poly: gothicArchFrame(), crease: 30 },
    { name: "cup", poly: cup, crease: 60 },
    { name: "ridge", poly: fracturedRidge({ seed: 473 }), crease: 40 },
    { name: "cloth", poly: drapedCloth({ seed: 473 }), crease: 70 },
    { name: "crown", poly: lobedCrown({ seed: 535 }), crease: 30 },
    { name: "pine_trunk", poly: pine.trunk, crease: 50 },
    { name: "pine_foliage", poly: pine.foliage, crease: 45 },
    { name: "splash", poly: curlingSplashRibbon(496), crease: 65 },
    { name: "puddle", poly: irregularPuddle(2.4, 496), crease: 55 },
  ];

  for (const s of specs) {
    assert.ok(s.poly.verts.length >= 12, `${s.name} has too few vertices`);
    assert.ok(s.poly.faces.length >= 8, `${s.name} has too few faces`);
    for (const [x, y, z] of s.poly.verts) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `${s.name} has NaN/Inf`);
    }
  }

  // Verify byte-for-byte determinism and glTF magic header ("glTF")
  const subset = specs.slice(0, 6);
  const runA = buildGlbParts(subset, true);
  const runB = buildGlbParts(subset, true);
  assert.equal(runA.bytes.length, runB.bytes.length);
  assert.ok(runA.bytes.length <= MAX_GLB_BYTES_PER_ASSET);
  assert.equal(new TextDecoder().decode(runA.bytes.subarray(0, 4)), "glTF");
  assert.deepEqual(runA.bytes, runB.bytes);
});

test("buildGlbParts quantizes raw input polys so sub-grid ULP noise produces identical bytes", () => {
  const basePoly = {
    verts: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ] as [number, number, number][],
    faces: [[0, 1, 2, 3]],
  };
  const perturbedPoly = {
    verts: basePoly.verts.map(([x, y, z], i) => [x + (i === 2 ? 1e-12 : -1e-12), y - 1e-12, z] as [number, number, number]),
    faces: basePoly.faces,
  };
  const a = buildGlbParts([{ name: "quad", poly: basePoly, crease: 35 }], true);
  const b = buildGlbParts([{ name: "quad", poly: perturbedPoly, crease: 35 }], true);
  assert.deepEqual(a.bytes, b.bytes);
});
