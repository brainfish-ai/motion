// The typed examples in examples/ts/ emit the committed JSON scenes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import cityBlock from "../../../examples/ts/city-block.ts";
import svgPainter from "../../../examples/ts/svg-painter.ts";
import rigWalk, { rigChecks } from "../../../examples/ts/rig-walk.ts";
import xrGallery from "../../../examples/ts/xr-gallery.ts";

const committed = (path: string) => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));

test("examples/ts/city-block.ts emits examples/city-block.json", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(cityBlock)), committed("examples/city-block.json"));
});

test("examples/ts/svg-painter.ts emits examples/svg-painter.json", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(svgPainter)), committed("examples/svg-painter.json"));
});

test("examples/ts/rig-walk.ts emits examples/rig-walk.json and its checks", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(rigWalk)), committed("examples/rig-walk.json"));
  assert.deepEqual(JSON.parse(JSON.stringify(rigChecks)), committed("examples/rig-walk.checks.json"));
});

test("examples/ts/xr-gallery.ts emits examples/xr-gallery.json", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(xrGallery)), committed("examples/xr-gallery.json"));
});

test("examples/ts/studio-product.ts emits examples/studio-product.json", async () => {
  const { default: studioProduct } = await import("../../../examples/ts/studio-product.ts");
  assert.deepEqual(JSON.parse(JSON.stringify(studioProduct)), committed("examples/studio-product.json"));
});

test("examples/ts/film-little-star.ts emits examples/film-little-star.json", async () => {
  const { default: filmLittleStar } = await import("../../../examples/ts/film-little-star.ts");
  assert.deepEqual(JSON.parse(JSON.stringify(filmLittleStar)), committed("examples/film-little-star.json"));
});

test("examples/ts/face-singer.ts emits examples/face-singer.json (cues come from the CLI)", async () => {
  const { default: faceSinger } = await import("../../../examples/ts/face-singer.ts");
  const file = committed("examples/face-singer.json");
  assert.ok(file.timeline.lipsync.song.visemes.length > 8, "motion-sdk lipsync filled the cues");
  file.timeline.lipsync.song.visemes = [];
  assert.deepEqual(JSON.parse(JSON.stringify(faceSinger)), file);
});

test("examples/ts/face-realistic.ts emits examples/face-realistic.json and the before scene (cues come from the CLI)", async () => {
  const { scene, before } = await import("../../../examples/ts/face-realistic.ts");
  const after = committed("examples/face-realistic.json");
  assert.ok(after.timeline.lipsync.talk.visemes.length > 8, "motion-sdk lipsync filled the cues");
  assert.ok(after.timeline.lipsync.talk.accents.length > 0, "motion-sdk lipsync filled the accents");
  after.timeline.lipsync.talk.visemes = [];
  after.timeline.lipsync.talk.accents = [];
  assert.deepEqual(JSON.parse(JSON.stringify(scene)), after);
  const old = committed("examples/face-realistic-before.json");
  assert.ok(old.timeline.lipsync.talk.visemes.length > 8, "before: motion-sdk lipsync filled the cues");
  old.timeline.lipsync.talk.visemes = [];
  assert.deepEqual(JSON.parse(JSON.stringify(before)), old);
});

test("examples/ts/face-ict.ts emits examples/face-ict.json (cues come from the CLI)", async () => {
  const { default: faceIct } = await import("../../../examples/ts/face-ict.ts");
  const file = committed("examples/face-ict.json");
  assert.ok(file.timeline.lipsync.talk.visemes.length > 8, "motion-sdk lipsync filled the cues");
  file.timeline.lipsync.talk.visemes = [];
  file.timeline.lipsync.talk.accents = [];
  assert.deepEqual(JSON.parse(JSON.stringify(faceIct)), file);
});

test("examples/ts/film-lantern-heart.ts emits examples/film-lantern-heart.json", async () => {
  const { default: filmLanternHeart } = await import("../../../examples/ts/film-lantern-heart.ts");
  assert.deepEqual(JSON.parse(JSON.stringify(filmLanternHeart)), committed("examples/film-lantern-heart.json"));
});
