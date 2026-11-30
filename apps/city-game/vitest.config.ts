import { defineConfig } from "vitest/config";

// Unit tests for the pure game logic (no GPU, no DOM). Playwright owns e2e/.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
