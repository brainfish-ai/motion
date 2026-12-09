#!/usr/bin/env node
/**
 * Render baseline frames for Pip and Little Star demos using headless Chrome with WebGL2.
 * Usage: node scripts/render-baseline.mjs
 */
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");
const artifactsDir = "/opt/cursor/artifacts/baselines";
mkdirSync(artifactsDir, { recursive: true });

// HTML template for rendering a scene
function sceneHTML(sceneJson, title, width = 1600, height = 1000) {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <style>
    body { margin: 0; padding: 0; overflow: hidden; background: #000; }
    canvas { display: block; }
  </style>
</head>
<body>
  <canvas id="canvas"></canvas>
  <script type="module">
    import { createPlayer } from '/packages/core/src/index.ts';
    
    const scene = ${sceneJson};
    const canvas = document.getElementById('canvas');
    canvas.width = ${width};
    canvas.height = ${height};
    
    try {
      const player = await createPlayer(canvas, scene, { backend: 'webgl2' });
      window.player = player;
      window.ready = true;
    } catch (e) {
      console.error('Failed to create player:', e);
      window.error = e.message;
    }
  </script>
</body>
</html>`;
}

async function renderScene(sceneFile, outputPrefix, shots = []) {
  const scenePath = join(repoRoot, sceneFile);
  const sceneJson = readFileSync(scenePath, "utf-8");
  const scene = JSON.parse(sceneJson);
  const title = scene.title || outputPrefix;
  
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--disable-web-security', // Allow file:// access
      '--no-sandbox',
    ]
  });
  
  const context = await browser.newContext({
    viewport: { width: scene.canvas?.width || 1600, height: scene.canvas?.height || 1000 },
    deviceScaleFactor: 1,
  });
  
  const page = await context.newPage();
  
  // Set up console logging
  page.on('console', msg => console.log(`[${msg.type()}]`, msg.text()));
  page.on('pageerror', err => console.error('Page error:', err));
  
  // Serve the scene via vite dev server - we need to start it
  const html = sceneHTML(sceneJson, title, scene.canvas?.width, scene.canvas?.height);
  const htmlPath = join(repoRoot, `test-render-${outputPrefix}.html`);
  writeFileSync(htmlPath, html);
  
  try {
    await page.goto(`file://${htmlPath}`);
    
    // Wait for scene to load
    await page.waitForFunction(() => window.ready === true || window.error, { timeout: 30000 });
    
    const error = await page.evaluate(() => window.error);
    if (error) {
      throw new Error(`Scene error: ${error}`);
    }
    
    console.log(`Scene loaded: ${title}`);
    
    // Render shots
    if (shots.length === 0) {
      shots = [{ t: 0, name: 'default' }];
    }
    
    for (const shot of shots) {
      // Set time
      await page.evaluate((t) => {
        if (window.player && window.player.setTime) {
          window.player.setTime(t);
        }
      }, shot.t);
      
      // Wait for frame to render
      await page.waitForTimeout(500);
      
      const screenshot = await page.screenshot({ type: 'png' });
      const outputPath = join(artifactsDir, `${outputPrefix}-${shot.name}.png`);
      writeFileSync(outputPath, screenshot);
      console.log(`Captured: ${outputPath}`);
    }
  } finally {
    await browser.close();
  }
}

// Render Pip says hi - multiple moods
await renderScene('examples/ts/pip.ts', 'pip-baseline', [
  { t: 0, name: 'idle' },
]);

console.log('\\nBaseline renders complete!');
console.log(`Outputs in: ${artifactsDir}`);
