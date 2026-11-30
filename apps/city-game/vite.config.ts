import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const repo = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  // Fonts are loaded on demand from /fonts/ (the game's HUD is HTML, but the
  // engine may still ask for one).
  publicDir: fileURLToPath(new URL("../../crates/motion-sdk-render/assets", import.meta.url)),
  server: { fs: { allow: [repo] }, port: 5174 },
  build: { target: "es2022", chunkSizeWarningLimit: 4096 },
});
