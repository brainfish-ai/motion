#!/usr/bin/env node
/**
 * Capture posters from VR panorama demos
 */

import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';

const SCENES = [
  { id: 'vr-kings-chamber', name: 'King\'s Chamber' },
  { id: 'vr-giza-night', name: 'Giza at Night' },
  { id: 'vr-rainforest', name: 'Rainforest Canyon' },
  { id: 'vr-orbital-deck', name: 'Orbital Deck' },
];

const BASE_URL = 'http://localhost:8080';

async function captureScene(browser, scene) {
  console.log(`\nCapturing ${scene.name}...`);
  
  const context = await browser.newContext({
    viewport: { width: 1080, height: 1080 },
  });
  
  const page = await context.newPage();
  
  try {
    const url = `${BASE_URL}/demos/${scene.id}?renderer=webgl2`;
    console.log(`  Loading: ${url}`);
    
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    
    // Wait for canvas to appear and render
    console.log('  Waiting for canvas...');
    const canvas = await page.waitForSelector('canvas', { timeout: 20000 });
    
    // Wait for scene to load
    console.log('  Waiting for scene to load...');
    await page.waitForTimeout(5000);
    
    // Capture screenshot
    console.log('  Capturing screenshot...');
    const screenshot = await canvas.screenshot({ type: 'png' });
    
    // Calculate stats
    const img = await import('sharp').then(m => m.default);
    const { data, info } = await img(screenshot)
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
    
    // Save to artifacts
    const outputPath = `/opt/cursor/artifacts/POSTER-${scene.id}.png`;
    writeFileSync(outputPath, screenshot);
    console.log(`  ✓ Saved to ${outputPath}`);
    console.log(`  Mean RGB: ${mean_r.toFixed(2)}, ${mean_g.toFixed(2)}, ${mean_b.toFixed(2)}`);
    console.log(`  Size: ${(screenshot.length / 1024).toFixed(1)}KB`);
    
    // Also save as JPEG for final poster (smaller)
    const jpeg = await img(screenshot)
      .jpeg({ quality: 85 })
      .toBuffer();
    
    const posterPath = `/opt/cursor/artifacts/POSTER-${scene.id}.jpg`;
    writeFileSync(posterPath, jpeg);
    console.log(`  ✓ JPEG poster: ${posterPath} (${(jpeg.length / 1024).toFixed(1)}KB)`);
    
    return {
      scene: scene.id,
      mean_rgb: [mean_r, mean_g, mean_b],
      size_png: screenshot.length,
      size_jpg: jpeg.length,
    };
  } finally {
    await context.close();
  }
}

async function main() {
  console.log('Capturing VR panorama posters...\n');
  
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
    try {
      const result = await captureScene(browser, scene);
      results.push(result);
    } catch (error) {
      console.error(`  ✗ Failed to capture ${scene.name}:`, error.message);
    }
  }
  
  await browser.close();
  
  console.log('\n=== Summary ===');
  for (const result of results) {
    console.log(`${result.scene}:`);
    console.log(`  RGB: ${result.mean_rgb.map(v => v.toFixed(2)).join(', ')}`);
    console.log(`  Sizes: ${(result.size_png / 1024).toFixed(1)}KB PNG, ${(result.size_jpg / 1024).toFixed(1)}KB JPG`);
  }
  
  console.log('\nDone!');
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
