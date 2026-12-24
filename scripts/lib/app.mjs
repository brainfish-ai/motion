// Shared browser setup for the screenshot and end-to-end scripts.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:4173";

async function reachable(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

/** Uses a running server, or builds and serves the app for the duration of the script. */
export async function ensureServer() {
  if (await reachable(BASE_URL)) return () => {};
  const vite = `${ROOT}node_modules/vite/bin/vite.js`;
  if (spawnSync(process.execPath, [vite, "build"], { cwd: ROOT, stdio: "inherit" }).status !== 0) {
    throw new Error("vite build failed");
  }
  const server = spawn(process.execPath, [vite, "preview"], { cwd: ROOT, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await reachable(BASE_URL)) return () => server.kill();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  server.kill();
  throw new Error(`No server at ${BASE_URL}`);
}

export function launch(options = {}) {
  const executablePath = process.env.CHROME_PATH ?? ["/usr/local/bin/google-chrome"].find(existsSync);
  return chromium.launch({ ...options, ...(executablePath && { executablePath }) });
}

/** Linux flags that reach the GPU, or Mesa's multithreaded software GL, from headless Chrome. */
const NATIVE_GL = ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist"];

/**
 * A browser for rendering frames: with native GL where it can make a WebGL 2 context, which is
 * many times faster than Chrome's own software renderer, and otherwise the default.
 */
export async function launchForRendering() {
  if (process.platform === "linux") {
    const browser = await launch({ args: NATIVE_GL });
    const page = await browser.newPage();
    const works = await page.evaluate(() => !!document.createElement("canvas").getContext("webgl2"));
    await page.close();
    if (works) return browser;
    await browser.close();
  }
  return launch();
}

/** A 1440×900 window. Reports the macOS platform so key labels match the design (⌘ rather than Ctrl). */
export async function newPage(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  await context.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  return { context, page, errors };
}

export async function open(page, query = "") {
  await page.goto(`${BASE_URL}/${query}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  await page.waitForTimeout(250);
}
