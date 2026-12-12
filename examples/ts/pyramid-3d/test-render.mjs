#!/usr/bin/env node
/**
 * Test render pyramid look system in headless Chrome.
 */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { writeFileSync, mkdirSync } from 'fs';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);
const __dirname = dirname(fileURLToPath(import.meta.url));

// Generate testbed scene JSON
console.log('Generating testbed scene...');
const { stdout } = await execAsync('node look-testbed.ts', { cwd: __dirname });
const scene = JSON.parse(stdout);

// Create test output directory
const outputDir = join(__dirname, 'test-renders');
mkdirSync(outputDir, { recursive: true });

// Save scene JSON
writeFileSync(join(outputDir, 'testbed.json'), JSON.stringify(scene, null, 2));
console.log('Scene saved to test-renders/testbed.json');

// Create HTML player page
const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Pyramid Look Test</title>
  <style>
    body { margin: 0; padding: 0; background: #000; overflow: hidden; }
    canvas { display: block; width: 100vw; height: 100vh; }
    #status { position: absolute; top: 10px; left: 10px; color: white; font-family: monospace; }
  </style>
</head>
<body>
  <div id="status">Loading...</div>
  <canvas id="canvas"></canvas>
  <script type="module">
    import { createPlayer } from '/packages/core/dist/index.js';
    
    const scene = ${JSON.stringify(scene)};
    const canvas = document.getElementById('canvas');
    const status = document.getElementById('status');
    
    try {
      status.textContent = 'Creating player...';
      const player = await createPlayer({ canvas, scene });
      status.textContent = 'Playing...';
      
      // Start animation
      player.play();
      
      // Expose for test
      window.player = player;
      window.ready = true;
    } catch (err) {
      status.textContent = 'Error: ' + err.message;
      console.error(err);
    }
  </script>
</body>
</html>`;

writeFileSync(join(outputDir, 'test.html'), html);
console.log('Test page saved to test-renders/test.html');

// Test configuration
const tests = [
  { name: 'webgpu-desktop', width: 1920, height: 1080, deviceScaleFactor: 1 },
  { name: 'webgl2-desktop', width: 1920, height: 1080, deviceScaleFactor: 1, forceWebGL: true },
  { name: 'webgpu-mobile', width: 393, height: 852, deviceScaleFactor: 2.75, isMobile: true },
  { name: 'webgl2-mobile', width: 393, height: 852, deviceScaleFactor: 2.75, isMobile: true, forceWebGL: true },
];

console.log('Launching browser...');
const browser = await chromium.launch({ headless: true });

for (const test of tests) {
  console.log(`\nRendering ${test.name}...`);
  
  const context = await browser.newContext({
    viewport: { width: test.width, height: test.height },
    deviceScaleFactor: test.deviceScaleFactor,
    isMobile: test.isMobile || false,
  });
  
  const page = await context.newPage();
  
  // Navigate to local server or file
  // For now, just create a data URL
  const dataUrl = `data:text/html;base64,${Buffer.from(html).toString('base64')}`;
  await page.goto(dataUrl);
  
  // Wait for player to be ready
  try {
    await page.waitForFunction(() => window.ready, { timeout: 10000 });
    
    // Let it render a bit
    await page.waitForTimeout(500);
    
    // Take screenshot
    const screenshotPath = join(outputDir, `${test.name}.png`);
    await page.screenshot({ path: screenshotPath, type: 'png' });
    console.log(`Screenshot saved: ${screenshotPath}`);
  } catch (err) {
    console.error(`Failed to render ${test.name}:`, err.message);
  }
  
  await context.close();
}

await browser.close();
console.log('\nDone! Check examples/ts/pyramid-3d/test-renders/ for screenshots');
