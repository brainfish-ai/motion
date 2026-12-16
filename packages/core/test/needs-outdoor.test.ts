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

test("plain fog without height stays off outdoor", () => {
  assert.equal(needsOutdoor(JSON.stringify({ environment: { fog: { density: 0.01, color: "#fff" } } })), false);
});
