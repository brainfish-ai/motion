import { params, run, fail } from "./harness.js";
import * as THREE from "three";
import * as S from "./three-scenes.js";
import { W, H } from "./common.js";

async function main() {
  const p = params, n = Number(p.n ?? 0), k = Number(p.k ?? 100);
  const canvas = document.querySelector("canvas");
  const webgpu = !!THREE.WebGPURenderer;
  const renderer = webgpu ? new THREE.WebGPURenderer({ canvas, antialias: p.msaa !== "1" }) : new THREE.WebGLRenderer({ canvas, antialias: p.msaa !== "1", powerPreference: "high-performance" });
  if (webgpu) await renderer.init();
  renderer.setPixelRatio(1);
  renderer.setSize(W, H);
  renderer.toneMapping = THREE.NeutralToneMapping;
  const built = {
    "cubes-instanced": () => S.cubesInstanced(renderer, n), "cubes-separate": () => S.cubesSeparate(renderer, n), pbr: () => S.pbr(renderer),
    vector: () => S.vector(renderer, n, p.mode !== "naive"), crowd: () => S.crowd(renderer, n), wall: () => S.wall(renderer, k, p.mode === "json"), empty: () => S.empty(renderer),
  }[p.scene]();
  const t0 = performance.now();
  let lastCalls = 0;
  renderer.setAnimationLoop(() => {
    built.update((performance.now() - t0) / 1000);
    renderer.render(built.scene, built.camera);
    lastCalls = webgpu ? renderer.info.render.drawCalls : renderer.info.render.calls;
  });
  window.__renderer = renderer;
  const setupMs = performance.now();
  let backendName = webgpu ? (renderer.backend.isWebGPUBackend ? "webgpu" : "webgl2(webgpu-fallback)") : "webgl2";
  run({
    engine: "three", backend: backendName, setupMs,
    stats: () => ({ drawCalls: lastCalls, triangles: webgpu ? renderer.info.render.triangles : renderer.info.render.triangles, threeVersion: THREE.REVISION }),
  });
}
main().catch(fail);
