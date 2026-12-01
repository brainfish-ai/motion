// The typed examples in examples/ts/ emit the committed JSON scenes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import cityBlock from "../../../examples/ts/city-block.ts";

const committed = (path: string) => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));

test("examples/ts/city-block.ts emits examples/benchmarks/city-block.json", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(cityBlock)), committed("examples/benchmarks/city-block.json"));
});
