import { defineConfig } from "@playwright/test";

// Headless Chrome on machines without a GPU: WebGPU runs on SwiftShader's
// Vulkan, WebGL2 on SwiftShader through ANGLE. Both are slow (a few FPS) but
// exercise the real pipelines.
const webgpuArgs = [
  "--enable-unsafe-webgpu",
  "--enable-features=Vulkan",
  "--use-angle=vulkan",
  "--use-vulkan=swiftshader",
  "--disable-vulkan-surface",
  "--ignore-gpu-blocklist",
];
const webglArgs = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4173",
    viewport: { width: 1280, height: 720 },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "webgpu", use: { browserName: "chromium", launchOptions: { args: webgpuArgs } }, metadata: { backend: "webgpu" } },
    { name: "webgl2", use: { browserName: "chromium", launchOptions: { args: webglArgs } }, metadata: { backend: "webgl2" } },
  ],
  webServer: {
    command: "npm run preview",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
