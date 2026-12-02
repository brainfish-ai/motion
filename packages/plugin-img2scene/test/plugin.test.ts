// The img2scene plugin: its manifest registers cleanly, the helpers build
// the scenes the compare expects, the framing check reads a trace, the
// committed demo JSON matches its TS, and `compare()` runs end to end when
// a `motion-sdk` binary is around.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checks, runCustomChecks, Trace, type TraceData } from "@motion-sdk/scene";
import { registerPlugins } from "@motion-sdk/scene/plugin";
import img2scene, { BACKDROP, frameHeight, matchesFraming, propScene, referenceCamera, turntable } from "../src/index.ts";
import { compare, formatReport } from "../src/node.ts";

const pkg = new URL("../", import.meta.url);

test("the plugin registers, and its skill file and CLI match the manifest", () => {
  const motion = registerPlugins(img2scene);
  assert.equal(motion.get("img2scene").version, JSON.parse(readFileSync(new URL("package.json", pkg), "utf8")).version);
  assert.deepEqual(motion.commands().map((c) => c.name), ["compare", "metrics", "info"]);
  for (const s of motion.skills()) {
    const md = readFileSync(new URL(s.path, pkg), "utf8");
    assert.match(md, new RegExp(`^---\\nname: ${s.name}\\n`));
  }
  assert.match(motion.agentsNote(), /node_modules\/@motion-sdk\/plugin-img2scene\/skills\/motion-sdk-img2scene\/SKILL\.md/);
  assert.equal(motion.helpers.img2scene.frameHeight(9), frameHeight(9));
});

test("referenceCamera and frameHeight do the photo maths", () => {
  assert.deepEqual(referenceCamera({ distance: 10 }), { position: [0, 0, 10], target: [0, 0, 0], fov: 25 });
  const c = referenceCamera({ distance: 10, elevation: 30, azimuth: 90, target: [0, 1, 0], fov: 30 });
  assert.deepEqual(c.position, [8.66, 6, 0]);
  assert.deepEqual(c.target, [0, 1, 0]);
  assert.equal(c.fov, 30);
  assert.ok(Math.abs(frameHeight(9) - 3.99) < 0.01);
  assert.ok(Math.abs(frameHeight(1, 90) - 2) < 1e-9);
});

test("propScene frames the scene like its photo with a flat backdrop", () => {
  const s = propScene({ reference: { width: 640, height: 480 }, camera: referenceCamera({ distance: 5 }), nodes: { a: {} }, post: { exposure: 0.2 } });
  assert.deepEqual(s.canvas, { width: 640, height: 480, fps: 30 });
  assert.deepEqual(s.environment, { background: { solid: BACKDROP } });
  assert.deepEqual(s.lighting, { rig: "studio_soft" });
  assert.deepEqual(s.post, { vignette: 0, bloom: 0, exposure: 0.2 });
  assert.deepEqual(s.timeline, { duration: 1 });
  assert.match(JSON.stringify(turntable("a", 4)), /"a".*360/);
});

const trace = (bounds: [number, number, number, number]): TraceData => ({
  fps: 1,
  duration: 1,
  aspect: 1,
  times: [0, 1],
  nodes: {
    mug: {
      position: [[0, 0, 0], [0, 0, 0]],
      rotation: [[0, 0, 0], [0, 0, 0]],
      scale: [[1, 1, 1], [1, 1, 1]],
      opacity: [1, 1],
      color: [[1, 0, 0], [1, 0, 0]],
      bounds: [bounds, bounds],
      frame_height: [4, 4],
    },
  },
});

test("matchesFraming passes inside the tolerance and fails with a fix outside it", async () => {
  const doc = checks([matchesFraming("mug", [0.3, 0.25, 0.7, 0.75])]);
  const pass = await runCustomChecks(doc, new Trace(trace([0.32, 0.26, 0.69, 0.77])));
  assert.deepEqual(pass, []);
  const fail = await runCustomChecks(doc, new Trace(trace([0.1, 0.25, 0.5, 0.75])));
  assert.equal(fail.length, 1);
  assert.match(fail[0].message, /mug bounds .* vs reference/);
  assert.match(JSON.stringify(fail[0]), /move the camera or the prop/);
});

test("committed demo scenes match their TS passes, and every demo improved", async () => {
  const demos = new URL("demos/", pkg);
  for (const demo of readdirSync(demos, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    const dir = new URL(`${demo.name}/`, demos);
    assert.ok(existsSync(new URL("reference.png", dir)), `${demo.name} has no reference.png`);
    const passes = readdirSync(dir).filter((f) => /^pass-\d+-[a-z-]+\.ts$/.test(f)).sort();
    assert.ok(passes.length >= 2, `${demo.name} needs at least 2 passes`);
    for (const file of passes) {
      const { scene } = (await import(new URL(file, dir).href)) as { scene: object };
      const committed = readFileSync(new URL(`passes/${file.replace(/\.ts$/, ".json")}`, dir), "utf8");
      assert.equal(JSON.stringify(scene, null, 2) + "\n", committed, `${demo.name}/${file} changed: run npm run demos`);
      assert.ok(existsSync(new URL(`sheets/${file.replace(/\.ts$/, ".png")}`, dir)));
    }
    const m = JSON.parse(readFileSync(new URL("metrics.json", dir), "utf8")) as { passes: { score: number; iou: number }[] };
    assert.equal(m.passes.length, passes.length);
    const [first, last] = [m.passes[0], m.passes.at(-1)!];
    assert.ok(last.score > first.score + 0.15, `${demo.name}: score ${first.score} -> ${last.score}`);
    assert.ok(last.iou > first.iou, `${demo.name}: iou ${first.iou} -> ${last.iou}`);
  }
});

const bin = process.env.MOTION_SDK_BIN;
test("compare() renders a demo and reports typed metrics", { skip: !bin || !existsSync(bin) ? "set MOTION_SDK_BIN to run" : false }, async () => {
  const dir = new URL("demos/mug/", pkg);
  const r = await compare(join(dir.pathname, "passes/pass-3-materials.json"), join(dir.pathname, "reference.png"));
  assert.equal(r.plugin, "img2scene");
  assert.deepEqual([r.render.width, r.render.height], [512, 512]);
  assert.ok(r.silhouette.iou > 0.8, `iou ${r.silhouette.iou}`);
  assert.ok(r.palette.delta_e < 8, `ΔE ${r.palette.delta_e}`);
  assert.ok(r.sheet && existsSync(r.sheet));
  assert.match(formatReport(r), /^score [\d.]+ \| iou/);
});
