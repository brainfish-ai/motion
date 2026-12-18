import { test } from "node:test";
import assert from "node:assert/strict";
import { needsOutdoor } from "../src/needs-outdoor.ts";

test("blade geometry needs the outdoor bundle", () => {
  assert.equal(needsOutdoor(JSON.stringify({ nodes: { g: { mesh: { geometry: { blade: {} } } } } })), true);
});

test("terrain valley and bowl need the outdoor bundle", () => {
  assert.equal(
    needsOutdoor(JSON.stringify({ nodes: { g: { mesh: { geometry: { terrain: { valley: { width: 1, walls: 1, rise: 1 } } } } } } })),
    true,
  );
  assert.equal(
    needsOutdoor(JSON.stringify({ nodes: { g: { mesh: { geometry: { terrain: { bowl: { radius: 1, depth: 1 } } } } } } })),
    true,
  );
});

test("mesh and environment wind need the outdoor bundle, cloth wind does not", () => {
  assert.equal(needsOutdoor(JSON.stringify({ nodes: { g: { mesh: { geometry: { box: {} }, wind: true } } } })), true);
  assert.equal(needsOutdoor(JSON.stringify({ environment: { wind: { amount: 0.4, speed: 1 } } })), true);
  const cloth = { nodes: { flag: { cloth: { size: [2, 1], wind: { direction: [1, 0, 0.3], strength: 5, turbulence: 0.5 } } } } };
  assert.equal(needsOutdoor(JSON.stringify(cloth)), false);
});

test("plain fog without height stays off outdoor", () => {
  assert.equal(needsOutdoor(JSON.stringify({ environment: { fog: { density: 0.01, color: "#fff" } } })), false);
});

test("height fog alone stays off outdoor for a print scene, which draws it", () => {
  const fog = JSON.stringify({ environment: { fog: { density: 0.01, height: 0, height_falloff: 4 } } });
  assert.equal(needsOutdoor(fog), true);
  assert.equal(needsOutdoor(fog, true), false);
  const grass = JSON.stringify({ environment: { fog: { density: 0.01, height: 0 } }, nodes: { g: { mesh: { geometry: { blade: {} } } } } });
  assert.equal(needsOutdoor(grass, true), true);
});
