// The loader can reach every engine bundle (tens of megabytes of WebAssembly).
// A build keeps only the ones it can use; the rest become a stub that says so.

import type { Plugin } from "vite";

const UNUSED = "\0motion-unused-bundle";

export function onlyBundles(keep: readonly string[]): Plugin {
  const bundled = new Set(keep);
  return {
    name: "motion-only-bundles",
    enforce: "pre",
    resolveId(source, importer) {
      const bundle = /\.\.\/wasm\/([a-z-]+)\/motion_sdk\.js$/.exec(source)?.[1];
      return bundle && !bundled.has(bundle) && /[\\/](@motion-sdk|packages)[\\/]core[\\/]/.test(importer ?? "") ? UNUSED : null;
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
