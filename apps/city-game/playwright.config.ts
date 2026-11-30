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

export default defineConfig({
  testDir: "e2e",
  testMatch: /\.spec\.ts$/,
  // CI runners render a frame every second or two, and the game steps in real time.
  timeout: 300_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4174",
    viewport: { width: 1280, height: 720 },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "webgpu", use: { browserName: "chromium", launchOptions: { args: webgpuArgs } }, metadata: { backend: "webgpu" } },
    { name: "webgl2", grep: /loads/, use: { browserName: "chromium", launchOptions: { args: webglArgs } }, metadata: { backend: "webgl2" } },
  ],
  webServer: {
    command: "npm run preview",
    url: "http://localhost:4174",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
