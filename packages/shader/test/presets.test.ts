import { test } from "node:test";
import assert from "node:assert/strict";
import { asciiPost, blueprintGridPost, glitchPost, inkWashPost } from "../src/index.ts";

test("zero-wasm post presets emit valid post-stage WGSL passes", () => {
  const passes = [glitchPost(), asciiPost({ cols: 120 }), blueprintGridPost(), inkWashPost()];
  for (const p of passes) {
    assert.equal(p.stage, "post");
    assert.ok(p.name.length > 0);
    assert.ok(p.wgsl.includes("color =") || p.wgsl.includes("color="));
    // Must obey custom_shader lint rules (no raw textureSample/textureLoad).
    assert.equal(p.wgsl.includes("textureSample"), false, p.name);
    assert.equal(p.wgsl.includes("textureLoad"), false, p.name);
    // Balanced braces
    let depth = 0;
    for (const ch of p.wgsl) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      assert.ok(depth >= 0, `unbalanced braces in ${p.name}`);
    }
    assert.equal(depth, 0, `unbalanced braces in ${p.name}`);
  }
  assert.equal(blueprintGridPost().needs_gbuf, true);
  const frameless = blueprintGridPost({ marginPx: 0 });
  assert.equal(frameless.params?.[3], 0);
  assert.ok(frameless.wgsl.includes("has_frame"));
});
