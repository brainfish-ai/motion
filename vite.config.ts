import react from "@vitejs/plugin-react-swc";
import { defineConfig, type Plugin } from "vite";
import pkg from "./package.json";

const UNUSED = "\0motion-unused-bundle";

/**
 * The viewport always uses the WebGL2 engine build, so the other renderer bundles the loader
 * can reach (tens of megabytes of WebAssembly) are replaced with a stub.
 */
function webglOnly(): Plugin {
  return {
    name: "motion-webgl-only",
    enforce: "pre",
    resolveId(source, importer) {
      const bundle = /\.\.\/wasm\/([a-z-]+)\/motion_sdk\.js$/.exec(source)?.[1];
      return bundle && bundle !== "webgl" && importer?.includes("@motion-sdk") ? UNUSED : null;
    },
    load(id) {
      if (id !== UNUSED) return null;
      return `const missing = () => Promise.reject(new Error("this renderer bundle is not included"));
export default missing;
export class Engine {}
export const validate = () => "{\\"issues\\":[]}";`;
    },
  };
}

export default defineConfig({
  plugins: [webglOnly(), react()],
  // The engine ships TypeScript and loads its WebAssembly relative to its own files.
  optimizeDeps: { exclude: ["@motion-sdk/core", "@motion-sdk/scene"] },
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  preview: { port: 4173, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2022", sourcemap: false },
});
