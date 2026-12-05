import { test } from "node:test";
import assert from "node:assert/strict";
import { boneChain, bristle, brush, cubicBezier, defineScene, duskPalette, flipbook, inked, pixelArt, key, mesh, paper, patch, shape, sound, spring, steps, text, track, watercolor, wiggle } from "../src/index.ts";

test("helpers build the plain JSON document", () => {
  const scene = defineScene({
    nodes: { orb: { mesh: mesh({ sphere: {} }, { material: "chrome" }) }, t: { text: text("Hi", { size: 1 }) } },
    timeline: { tracks: { a: track("orb", "opacity", [key(0, 0), key(1, 1, spring({ stiffness: 200 }))], { curve: "smooth" }) } },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(scene)), {
    nodes: { orb: { mesh: { geometry: { sphere: {} }, material: "chrome" } }, t: { text: { content: "Hi", size: 1 } } },
    timeline: {
      tracks: {
        a: {
          target: "orb",
          property: "opacity",
          keyframes: [
            { t: 0, value: 0 },
            { t: 1, value: 1, easing: { spring: { stiffness: 200 } } },
          ],
          curve: "smooth",
        },
      },
    },
  });
  assert.deepEqual(shape({ circle: 1 }), { geometry: { shape: { circle: 1 } } });
  assert.deepEqual(cubicBezier(0.2, 0.8, 0.2, 1), { cubic_bezier: [0.2, 0.8, 0.2, 1] });
  assert.deepEqual(steps(4), { steps: 4 });
});

test("patch helpers emit RFC 6902 ops", () => {
  assert.deepEqual(patch.replace("/nodes/orb/transform/position", [0, 1, 0]), {
    op: "replace",
    path: "/nodes/orb/transform/position",
    value: [0, 1, 0],
  });
  assert.deepEqual(patch.remove("/nodes/orb"), { op: "remove", path: "/nodes/orb" });
  assert.deepEqual(patch.move("/nodes/a", "/nodes/b"), { op: "move", from: "/nodes/a", path: "/nodes/b" });
  assert.deepEqual(patch.copy("/nodes/a", "/nodes/b"), { op: "copy", from: "/nodes/a", path: "/nodes/b" });
  assert.deepEqual(patch.test("/timeline/duration", 5), { op: "test", path: "/timeline/duration", value: 5 });
  assert.deepEqual(patch.add("/shots/-", { duration: 2 }), { op: "add", path: "/shots/-", value: { duration: 2 } });
});

test("brush and pattern helpers", () => {
  assert.deepEqual(brush([[0, 0], [1, 1]], 0.2, { wobble: 0.3 }), {
    line: [[0, 0], [1, 1]],
    stroke: 0.2,
    smooth: true,
    taper: [0.2, 0.4],
    wobble: 0.3,
  });
  assert.equal(paper(0.3), "paper(0.3)");
  assert.equal(watercolor(0.4, 7.9), "watercolor(0.4, 7)");
  assert.equal(bristle(0.6), "bristle(0.6)");
});

test("boneChain builds a parented chain", () => {
  assert.deepEqual(boneChain(["hip", "knee", "ankle"], [1, 0.9], { parent: "body", origin: [0, -1, 0] }), {
    hip: { parent: "body", transform: { position: [0, -1, 0] } },
    knee: { parent: "hip", transform: { position: [1, 0, 0] } },
    ankle: { parent: "knee", transform: { position: [0.9, 0, 0] } },
  });
});

test("sound builds an audio clip", () => {
  const scene = defineScene({ audio: [sound("vo.wav", { start: 1.5, volume: 0.8 }), sound("clicks", { in_beats: true })] });
  assert.deepEqual(scene.audio, [{ src: "vo.wav", start: 1.5, volume: 0.8 }, { src: "clicks", in_beats: true }]);
});

test("stylise and wiggle helpers", () => {
  assert.deepEqual(wiggle([0, 0, 3], { fps: 12, hold: true }), { amount: [0, 0, 3], fps: 12, hold: true });
  const look = inked({ hatch: 0.8, boil: 0 });
  assert.equal(look.hatch, 0.8);
  assert.equal(look.boil, 0);
  assert.equal(look.ink, 0.45);
});

test("pixelArt keeps the defaults and applies overrides", () => {
  assert.deepEqual(pixelArt(), { size: 4, supersample: 2, vote: true, dither: 0.5 });
  const look = pixelArt({ size: 2, palette: [...duskPalette], dither: 0 });
  assert.equal(look.size, 2);
  assert.equal(look.supersample, 2);
  assert.equal(look.dither, 0);
  assert.ok(duskPalette.length >= 2 && duskPalette.length <= 32);
});

test("flipbook() builds a sprite-sheet texture map", () => {
  assert.deepEqual(flipbook("fire", 4, 4, { fps: 24 }), { texture: "fire", flipbook: { columns: 4, rows: 4, fps: 24 } });
  assert.deepEqual(flipbook("knight", 8, 1, { by: "angle", offset: [0, 0.5] }), {
    texture: "knight",
    offset: [0, 0.5],
    flipbook: { columns: 8, rows: 1, by: "angle" },
  });
  const scene = defineScene({
    textures: { mask: { src: "mask.png" } },
    materials: { smoke: { alpha_map: flipbook("mask", 4, 2, { by: "index", frame: 3 }), alpha_cutoff: 0.4 } },
  });
  assert.equal(scene.materials?.smoke.alpha_map?.flipbook?.frame, 3);
});
