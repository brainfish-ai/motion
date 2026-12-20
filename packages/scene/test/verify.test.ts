import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checks, defineScene, expect, expectIn, key, shape, track, type Node } from "../src/index.ts";
import { formatDiagnostics, formatFailures, selfCheck, verify } from "../src/verify.ts";

test("check builders emit the JSON form", () => {
  const doc = checks(
    [
      expect("ball").movesRight({ during: [0, 1], min: 2 }),
      expect("ball").endsAt([4, 0], { tol: 0.1 }),
      expect("ball").startsAt([-4, 0]),
      expect("card").rotates(90, { during: [0, 1] }),
      expect("card").scales(2),
      expect("title").visibleDuring([0.5, 2]),
      expect("title").hiddenAt(0),
      expect("title").fadesIn({ during: [0, 0.5] }),
      expect("title").appearsBefore("subtitle", { gap: 0.25 }),
      expect("title").before("subtitle"),
      [expect("ball").overlaps("wall", { throughout: true }), expect("ball").doesNotOverlap("wall")],
      expect("ball").leftOf("wall"),
      expect("logo").staysInFrame({ margin: 0.05 }),
      expect("logo").colorIs("#ff0000", { at: 1 }),
    ],
    { fps: 30 },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), {
    fps: 30,
    checks: [
      { moves: { node: "ball", direction: "right", during: [0, 1], min_distance: 2 } },
      { position: { node: "ball", value: [4, 0], tol: 0.1 } },
      { position: { node: "ball", value: [-4, 0], at: 0 } },
      { rotates: { node: "card", degrees: 90, during: [0, 1] } },
      { scales: { node: "card", factor: 2 } },
      { visible: { node: "title", during: [0.5, 2] } },
      { hidden: { node: "title", during: [0, 0] } },
      { fades_in: { node: "title", during: [0, 0.5] } },
      { appears_before: { node: "title", other: "subtitle", gap: 0.25 } },
      { before: { node: "title", other: "subtitle" } },
      { overlaps: { node: "ball", other: "wall", throughout: true } },
      { does_not_overlap: { node: "ball", other: "wall" } },
      { relative: { node: "ball", side: "left_of", other: "wall" } },
      { stays_in_frame: { node: "logo", margin: 0.05 } },
      { color: { node: "logo", value: "#ff0000", at: 1 } },
    ],
  });
});

const scene = defineScene({
  canvas: { width: 1600, height: 900 },
  camera: { projection: "orthographic", ortho_height: 9, position: [0, 0, 10] },
  nodes: { ball: { transform: { position: [-4, 0, 0] }, mesh: shape({ circle: 0.5 }) } },
  timeline: { duration: 1, tracks: { roll: track("ball", "position", [key(0, [-4, 0, 0]), key(1, [-6, 0, 0])]) } },
});

test("expectIn limits ids to the scene's nodes", () => {
  const s = { nodes: { ball: {}, wall: {} } } as const;
  const e = expectIn(s);
  assert.deepEqual(e("ball").movesUp(), { moves: { node: "ball", direction: "up" } });
  // @ts-expect-error `bal` is not a node of `s`.
  e("bal");
});

// The CLI is native: point MOTION_SDK_BIN at it, or build it into target/.
const local = fileURLToPath(new URL("../../../target/debug/motion-sdk", import.meta.url));
const bin = process.env.MOTION_SDK_BIN ?? (existsSync(local) ? local : undefined);

test("verify() runs the CLI and returns failures with hints", { skip: !bin && "no motion-sdk binary (set MOTION_SDK_BIN)" }, async () => {
  const report = await verify(scene, checks([expect("ball").movesRight(), expect("ball").staysInFrame()]), { bin });
  assert.equal(report.ok, false);
  assert.equal(report.passed, 1);
  assert.equal(report.failures[0].code, "moved_wrong_way");
  assert.match(report.failures[0].hint, /world \+x/);
  assert.match(formatFailures(report), /1 of 2 checks passed/);
  const fixed = await verify(
    { ...scene, timeline: { duration: 1, tracks: { roll: track("ball", "position", [key(0, [-4, 0, 0]), key(1, [4, 0, 0])]) } } },
    checks([expect("ball").movesRight(), expect("ball").endsAt([4, 0])]),
    { bin },
  );
  assert.equal(fixed.ok, true, formatFailures(fixed));
});

test("selfCheck() reports placement problems with patches", { skip: !bin && "no motion-sdk binary (set MOTION_SDK_BIN)" }, async () => {
  const crate = (y: number): Node => ({ transform: { position: [0, y, 0] }, mesh: { geometry: { box: {} } } });
  const floating = defineScene({ ground: { y: 0 }, camera: { position: [0, 2, 6], target: [0, 0.5, 0] }, nodes: { crate: crate(0.7) } });
  const report = await selfCheck(floating, { bin, focus: ["crate"] });
  const d = report.diagnostics.find((x) => x.code === "floating");
  assert.ok(d, formatDiagnostics(report));
  assert.equal(d.node, "crate");
  assert.deepEqual(d.patch?.[0], { op: "replace", path: "/nodes/crate/transform/position", value: [0, 0.5, 0] });
  assert.equal(report.parts[0].mesh?.watertight, true);
  assert.match(formatDiagnostics(report), /floats 0\.200 above the ground/);
  const fixed = await selfCheck({ ...floating, nodes: { crate: crate(0.5) } }, { bin });
  assert.equal(fixed.diagnostics.length, 0, formatDiagnostics(fixed));
});
