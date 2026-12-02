import { params, run, fail } from "./harness.js";
import { createPlayer, OVERRIDE_LEN } from "@motion-sdk/core";
import * as S from "./motion-scenes.js";
import { W, H, wallUpdate } from "./common.js";

async function main() {
  const p = params, n = Number(p.n ?? 0), k = Number(p.k ?? 100);
  const canvas = document.querySelector("canvas");
  canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  const scene = {
    "cubes-instanced": () => S.cubesInstanced(n), "cubes-separate": () => S.cubesSeparate(n), pbr: () => S.pbr(),
    vector: () => S.vector(n), crowd: () => S.crowd(n), wall: () => S.wall(), empty: () => S.empty(),
  }[p.scene]();
  // Diagnostics: ?msaa=1 and ?refl=none override post.msaa and environment reflections.
  if (p.msaa) scene.post = { ...scene.post, msaa: Number(p.msaa) };
  if (p.refl) scene.environment = { ...scene.environment, reflections: p.refl };
  let onFrame;
  if (p.scene === "wall") {
    let frame = 0, idx = null; const rec = new Float32Array(k * OVERRIDE_LEN);
    onFrame = (_dt, player) => {
      frame++;
      const t = player.time;
      if (p.mode === "overrides") {
        idx ??= Array.from({ length: 1000 }, (_, i) => player.nodeIndex(`c${i}`));
        let r = 0;
        wallUpdate(frame, k, t, (i, x, y, z) => { rec.set([idx[i], x, y, z, 0, 0, 0, 1, 1, 1], r * OVERRIDE_LEN); r++; });
        player.setTransforms(rec, r);
      } else {
        const ops = [];
        wallUpdate(frame, k, t, (i, x, y, z) => ops.push({ op: "replace", path: `/nodes/c${i}/transform/position`, value: [x, y, z] }));
        player.patch(ops);
      }
    };
  }
  const errors = [];
  const player = await createPlayer(canvas, scene, {
    backend: p.backend, maxPixelRatio: 1, trackScroll: false, audio: false, onFrame,
    onError: (m) => errors.push(m),
  });
  window.__player = player;
  const setupMs = performance.now();
  run({
    engine: "motion", backend: player.backend, setupMs,
    stats: () => ({
      drawCalls: player.stats.drawCalls, instances: player.stats.instances, revision: player.stats.revision,
      rejected: player.stats.rejected, wasmBytes: player.bundle.memory.buffer.byteLength,
      adapter: player.adapter(), gpuError: player.gpuError(), errors: errors.slice(0, 3),
    }),
  });
}
main().catch(fail);
