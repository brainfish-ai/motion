import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const repo = fileURLToPath(new URL("../..", import.meta.url));

/** Inline `file("...svg", import.meta.url)` calls in TS demos so they run in the browser without `node:fs`. */
function inlineSvgFileCalls(): Plugin {
  const re = /\bfile(?:<[^>]+>)?\(\s*(["'])([^"']+\.svg)\1\s*,\s*import\.meta\.url\s*\)/g;
  return {
    name: "inline-svg-file-calls",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith(".ts") || id.includes("?") || !code.includes("import.meta.url")) return null;
      let changed = false;
      const out = code.replace(re, (_m, _q, relPath: string) => {
        const abs = resolve(dirname(id), relPath);
        this.addWatchFile(abs);
        changed = true;
        return JSON.stringify(readFileSync(abs, "utf8"));
      });
      return changed ? { code: out, map: null } : null;
    },
  };
}

export default defineConfig({
  plugins: [inlineSvgFileCalls()],
  // Serves crates/motion-sdk-render/assets/fonts at /fonts/ (loaded on demand).
  publicDir: fileURLToPath(new URL("../../crates/motion-sdk-render/assets", import.meta.url)),
  server: { fs: { allow: [repo] } },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 4096,
    // The WebXR demo (xr.html) is its own page so the playground never loads the XR bundles.
    rollupOptions: { input: { 
      main: fileURLToPath(new URL("index.html", import.meta.url)), 
      xr: fileURLToPath(new URL("xr.html", import.meta.url)),
      "motion-blur": fileURLToPath(new URL("motion-blur.html", import.meta.url)),
      "vr-panoramas": fileURLToPath(new URL("vr-panoramas.html", import.meta.url))
    } },
  },
});
