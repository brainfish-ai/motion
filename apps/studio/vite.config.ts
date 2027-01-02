import react from "@vitejs/plugin-react-swc";
import { defineConfig } from "vite";
import pkg from "./package.json";
import { onlyBundles } from "./vite-bundles";

export default defineConfig({
  // The editor viewport draws with WebGL2; Play adds the lean WebGPU renderer and live physics;
  // trailers path trace on the CPU.
  plugins: [onlyBundles(["webgl", "webgpu", "live", "path-trace"]), react()],
  // The engine ships TypeScript and loads its WebAssembly relative to its own files.
  optimizeDeps: { exclude: ["@motion-sdk/core", "@motion-sdk/scene"] },
  worker: { format: "es" },
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  preview: { port: 4173, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2022", sourcemap: false },
});
