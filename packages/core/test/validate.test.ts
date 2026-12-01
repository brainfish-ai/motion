// Needs the authoring wasm bundle (scripts/build-wasm.sh webgpu-authoring).
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatIssues, isRenderable, validate } from "../src/validate.ts";

test("a clean scene has no issues", async () => {
  const report = await validate({ nodes: { orb: { mesh: { geometry: { sphere: {} } } } } }, { final: true });
  assert.deepEqual(report, { issues: [] });
});

test("issues carry paths and suggested fixes", async () => {
  const report = await validate('{"nodes": {"orb": {"mesh": {"geometry": {"spher": {}}}}}}', { final: true });
  assert.equal(isRenderable(report), false);
  const [issue] = report.issues;
  assert.equal(issue.severity, "error");
  assert.match(issue.path, /^\/nodes\/orb/);
  assert.ok(issue.suggested_fix.length > 0);
  assert.match(formatIssues(report), /^error \w+ \/nodes\/orb/);
});

test("final mode turns dangling references into errors", async () => {
  const scene = { nodes: { orb: { mesh: { geometry: { sphere: {} }, material: "missing" } } } };
  const streaming = await validate(scene);
  const final = await validate(scene, { final: true });
  assert.ok(streaming.issues.every((i) => i.severity === "warning"), formatIssues(streaming));
  assert.ok(final.issues.some((i) => i.severity === "error"), formatIssues(final));
});

test("the typed examples validate clean", async () => {
  const { default: cityBlock } = await import("../../../examples/ts/city-block.ts");
  const { scene: helloOrb } = await import("../../../examples/ts/hello-orb.ts");
  for (const scene of [cityBlock, helloOrb]) {
    const report = await validate(scene, { final: true });
    assert.equal(formatIssues(report), "");
  }
});
