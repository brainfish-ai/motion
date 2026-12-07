/**
 * Rebuild the demo evidence: for every demo, write each pass's scene JSON,
 * run `motion-sdk img2scene compare` against the reference, and save the
 * sheet and the metrics. A demo's `reference.png` is rendered first from its
 * `reference-scene.ts` (a Motion render standing in for a photo). Needs the `motion-sdk` and `motion-sdk-img2scene`
 * binaries (`cargo build --release -p motion-sdk-cli -p motion-sdk-img2scene`,
 * then `MOTION_SDK_BIN=target/release/motion-sdk`).
 *
 *   node packages/plugin-img2scene/demos/build.ts [demo...]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { compare } from "../src/node.ts";

const root = new URL("./", import.meta.url);
const only = process.argv.slice(2);
const demos = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && (only.length === 0 || only.includes(d.name)))
  .map((d) => d.name);

for (const demo of demos) {
  const dir = new URL(`${demo}/`, root);
  const passes = readdirSync(dir)
    .filter((f) => /^pass-\d+-[a-z-]+\.ts$/.test(f))
    .sort();
  mkdirSync(new URL("passes/", dir), { recursive: true });
  mkdirSync(new URL("sheets/", dir), { recursive: true });
  if (existsSync(new URL("reference-scene.ts", dir))) {
    const { scene } = (await import(new URL("reference-scene.ts", dir).href)) as { scene: object };
    const ref = new URL("reference.json", dir);
    writeFileSync(ref, JSON.stringify(scene));
    execFileSync(process.env.MOTION_SDK_BIN ?? "motion-sdk", ["render", ref.pathname, "--t", "0", "-o", new URL("reference.png", dir).pathname], { stdio: "inherit" });
  }
  const rows = [];
  for (const file of passes) {
    const id = file.replace(/\.ts$/, "");
    const { scene } = (await import(new URL(file, dir).href)) as { scene: object };
    const json = new URL(`passes/${id}.json`, dir);
    writeFileSync(json, JSON.stringify(scene, null, 2) + "\n");
    const sheet = new URL(`sheets/${id}.png`, dir).pathname;
    const r = await compare(json.pathname, new URL("reference.png", dir).pathname, { sheet });
    rows.push({
      pass: id,
      score: r.score,
      iou: r.silhouette.iou,
      iou_aligned: r.silhouette.iou_aligned,
      palette_delta_e: r.palette.delta_e,
      phash_similarity: r.phash.similarity,
      hints: r.hints,
    });
    console.log(`${demo} ${id}: score ${r.score}, iou ${r.silhouette.iou} (aligned ${r.silhouette.iou_aligned}), ΔE ${r.palette.delta_e}, phash ${r.phash.similarity}`);
    for (const h of r.hints) console.log(`  - ${h}`);
  }
  writeFileSync(new URL("metrics.json", dir), JSON.stringify({ demo, passes: rows }, null, 2) + "\n");
}
