#!/usr/bin/env node
/**
 * Verify VR panoramas render correctly from static build
 */

import { chromium } from 'playwright';
import { writeFileSync } from 'fs';
import { createHash } from 'crypto';

const SCENES = [
  { id: 'vr-kings-chamber', name: 'King\'s Chamber' },
  { id: 'vr-giza-night', name: 'Giza at Night' },
  { id: 'vr-rainforest', name: 'Rainforest Canyon' },
  { id: 'vr-orbital-deck', name: 'Orbital Deck' },
];

const BASE_URL = 'http://localhost:8080';

async function captureScene(browser, scene) {
  console.log(`\n=== ${scene.name} ===`);
  
  const context = await browser.newContext({
    viewport: { width: 1080, height: 1080 },
  });
  
  const page = await context.newPage();
  
  // Listen for console errors
  const errors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  });
  
  try {
    const url = `${BASE_URL}/demos/${scene.id}?renderer=webgl2`;
    console.log(`Loading: ${url}`);
    
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    
    // Wait for the stage to appear
    console.log('Waiting for stage...');
    await page.waitForTimeout(8000); // Give it time to load
    
    // Try to find canvas or capture whole page
    const screenshot = await page.screenshot({ type: 'png' });
    
    // Calculate stats with Pillow (via sharp)
    const sharp = await import('sharp').then(m => m.default);
    const { data, info } = await sharp(screenshot)
      .raw()
      .toBuffer({ resolveWithObject: true });
    
    const r = [], g = [], b = [];
    for (let i = 0; i < data.length; i += info.channels) {
      r.push(data[i]);
      g.push(data[i + 1]);
      b.push(data[i + 2]);
    }
    
    const mean_r = r.reduce((a, b) => a + b) / r.length;
    const mean_g = g.reduce((a, b) => a + b) / g.length;
    const mean_b = b.reduce((a, b) => a + b) / b.length;
    
    // Calculate MD5
    const md5 = createHash('md5').update(screenshot).digest('hex');
    
    // Save
    const outputPath = `/opt/cursor/artifacts/VERIFY-${scene.id}.png`;
    writeFileSync(outputPath, screenshot);
    
    console.log(`✓ Captured ${outputPath}`);
    console.log(`  Mean RGB: R=${mean_r.toFixed(2)}, G=${mean_g.toFixed(2)}, B=${mean_b.toFixed(2)}`);
    console.log(`  Size: ${(screenshot.length / 1024).toFixed(1)}KB`);
    console.log(`  MD5: ${md5}`);
    
    if (errors.length > 0) {
      console.log(`  ⚠ Console errors:`);
      errors.forEach(err => console.log(`    ${err}`));
    }
    
    return {
      scene: scene.id,
      mean_rgb: [mean_r, mean_g, mean_b],
      md5,
      size: screenshot.length,
      errors,
    };
  } catch (error) {
    console.error(`✗ Failed: ${error.message}`);
    return {
      scene: scene.id,
      error: error.message,
    };
  } finally {
    await context.close();
  }
}

async function main() {
  console.log('Verifying VR panoramas from static build with WebGL2...\n');
  
  const browser = await chromium.launch({
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });
  
  const results = [];
  
  for (const scene of SCENES) {
    const result = await captureScene(browser, scene);
    results.push(result);
  }
  
  await browser.close();
  
  // Calculate pairwise differences
  console.log('\n=== Pairwise Scene Differences ===');
  for (let i = 0; i < results.length - 1; i++) {
    if (!results[i].mean_rgb || !results[i + 1].mean_rgb) continue;
    
    const r1 = results[i].mean_rgb;
    const r2 = results[i + 1].mean_rgb;
    
    let diffSum = 0;
    for (let c = 0; c < 3; c++) {
      diffSum += Math.abs(r1[c] - r2[c]);
    }
    const diffPct = (diffSum / (255 * 3)) * 100;
    
    console.log(`${results[i].scene} vs ${results[i + 1].scene}: ${diffPct.toFixed(2)}% different`);
  }
  
  console.log('\n=== Summary ===');
  const success = results.filter(r => r.mean_rgb).length;
  console.log(`Captured: ${success}/${results.length} scenes`);
  console.log('\nFrames saved to /opt/cursor/artifacts/VERIFY-*.png');
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
