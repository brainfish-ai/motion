import { defineConfig } from "@playwright/test";

// Headless Chrome on machines without a GPU. WebGPU runs on SwiftShader's
// Vulkan and the compositor on SwiftShader through ANGLE, so WebGPU canvases
// can be presented (with ANGLE on Vulkan, which CI runners lack, Chrome
// destroys the WebGPU device at the first present). WebGL2 uses the same
// ANGLE/SwiftShader path. Both are slow (a few FPS) but run the real pipelines.
const webgpuArgs = [
  "--enable-unsafe-webgpu",
  "--enable-features=Vulkan",
  "--use-vulkan=swiftshader",
  "--use-webgpu-adapter=swiftshader",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--ignore-gpu-blocklist",
];
const webglArgs = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
// WebGPU adapters exist but presenting destroys the device: the loader must
// recover onto WebGL2.
const lostDeviceArgs = ["--enable-unsafe-webgpu", ...webglArgs];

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
    { name: "webgpu", testIgnore: /fallback\.spec\.ts/, use: { browserName: "chromium", launchOptions: { args: webgpuArgs } }, metadata: { backend: "webgpu" } },
    { name: "webgl2", testIgnore: /fallback\.spec\.ts/, use: { browserName: "chromium", launchOptions: { args: webglArgs } }, metadata: { backend: "webgl2" } },
    {
      name: "device-lost",
      testMatch: /fallback\.spec\.ts/,
      use: { browserName: "chromium", launchOptions: { args: lostDeviceArgs } },
    },
  ],
  webServer: {
    command: "npm run preview",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
