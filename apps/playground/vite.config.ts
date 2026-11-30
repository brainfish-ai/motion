import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const repo = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  // Serves crates/motion-sdk-render/assets/fonts at /fonts/ (loaded on demand).
  publicDir: fileURLToPath(new URL("../../crates/motion-sdk-render/assets", import.meta.url)),
  server: { fs: { allow: [repo] } },
  build: { target: "es2022", chunkSizeWarningLimit: 4096 },
});
