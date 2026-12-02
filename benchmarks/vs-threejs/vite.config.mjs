import { defineConfig } from "vite";
import { resolve } from "node:path";
const repo = resolve(import.meta.dirname, "../..");
// --mode webgpu aliases `three` to the WebGPU build (as three.js's own WebGPU examples do).
export default defineConfig(({ mode }) => ({
  base: "./",
  logLevel: "warn",
  resolve: {
    alias: [
      { find: "@motion-sdk/core", replacement: `${repo}/packages/core/src/index.ts` },
      { find: "@motion-sdk/scene", replacement: `${repo}/packages/scene/src/index.ts` },
      ...(mode === "webgpu" ? [{ find: /^three$/, replacement: resolve(import.meta.dirname, "node_modules/three/build/three.webgpu.js") }] : []),
    ],
  },
  build: {
    outDir: `dist/${process.env.BENCH_OUT ?? mode}`,
    emptyOutDir: true,
    target: "es2022",
    reportCompressedSize: false,
    chunkSizeWarningLimit: 10000,
    rollupOptions: { input: Object.fromEntries((process.env.BENCH_PAGES ?? "motion,three").split(",").map((p) => [p, resolve(import.meta.dirname, `${p}.html`)])) },
  },
}));
