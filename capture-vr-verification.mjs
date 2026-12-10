#!/usr/bin/env node
/**
 * Capture VR panorama verification frames: default, after drag, after W key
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

async function captureScene(browser, scene) {
  console.log(`\n=== ${scene.name} ===`);
  
  const context = await browser.newContext({
    viewport: { width: 1080, height: 1080 },
  });
  
  const page = await context.newPage();
  
  try {
    const url = `http://localhost:8080/demos/${scene.id}?renderer=webgl2`;
    console.log(`Loading: ${url}`);
    
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(8000); // Wait for scene to load
    
    // Find canvas
    const canvas = await page.$('canvas');
    if (!canvas) throw new Error('No canvas found');
    
    // 1. Default frame
    console.log('Capturing default frame...');
    const defaultShot = await canvas.screenshot({ type: 'png' });
    const defaultPath = `/opt/cursor/artifacts/${scene.id}-default.png`;
    writeFileSync(defaultPath, defaultShot);
    
    const sharp = await import('sharp').then(m => m.default);
    const { data: d1, info: i1 } = await sharp(defaultShot).raw().toBuffer({ resolveWithObject: true });
    const mean1 = calculateMean(d1, i1.channels);
    const md51 = createHash('md5').update(defaultShot).digest('hex');
    
    console.log(`  Default: mean RGB=(${mean1.map(v => v.toFixed(2)).join(', ')}), md5=${md51.substring(0, 12)}, ${(defaultShot.length / 1024).toFixed(1)}KB`);
    
    // 2. After drag (300px right)
    console.log('Dragging 300px right...');
    const box = await canvas.boundingBox();
    if (!box) throw new Error('No canvas box');
    
    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 300, startY, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    
    console.log('Capturing after-drag frame...');
    const dragShot = await canvas.screenshot({ type: 'png' });
    const dragPath = `/opt/cursor/artifacts/${scene.id}-drag.png`;
    writeFileSync(dragPath, dragShot);
    
    const { data: d2, info: i2 } = await sharp(dragShot).raw().toBuffer({ resolveWithObject: true });
    const mean2 = calculateMean(d2, i2.channels);
    const md52 = createHash('md5').update(dragShot).digest('hex');
    
    console.log(`  After drag: mean RGB=(${mean2.map(v => v.toFixed(2)).join(', ')}), md5=${md52.substring(0, 12)}, ${(dragShot.length / 1024).toFixed(1)}KB`);
    
    // Calculate difference
    const diff = meanAbsDiff(d1, d2, i1.channels);
    console.log(`  Mean abs diff: ${diff.toFixed(2)} ${diff > 10 ? '✓ PASS' : '✗ FAIL (need >10)'}`);
    
    // 3. Hold W for 1s
    console.log('Holding W for 1s...');
    await page.keyboard.down('w');
    await page.waitForTimeout(1000);
    await page.keyboard.up('w');
    await page.waitForTimeout(500);
    
    console.log('Capturing after-W frame...');
    const wShot = await canvas.screenshot({ type: 'png' });
    const wPath = `/opt/cursor/artifacts/${scene.id}-w.png`;
    writeFileSync(wPath, wShot);
    
    const { data: d3, info: i3 } = await sharp(wShot).raw().toBuffer({ resolveWithObject: true });
    const mean3 = calculateMean(d3, i3.channels);
    const md53 = createHash('md5').update(wShot).digest('hex');
    
    console.log(`  After W: mean RGB=(${mean3.map(v => v.toFixed(2)).join(', ')}), md5=${md53.substring(0, 12)}, ${(wShot.length / 1024).toFixed(1)}KB`);
    
    return {
      scene: scene.id,
      default: { mean: mean1, md5: md51 },
      drag: { mean: mean2, md5: md52, diff },
      w: { mean: mean3, md5: md53 },
      dragPass: diff > 10,
    };
  } finally {
    await context.close();
  }
}

function calculateMean(data, channels) {
  const r = [], g = [], b = [];
  for (let i = 0; i < data.length; i += channels) {
    r.push(data[i]);
    g.push(data[i + 1]);
    b.push(data[i + 2]);
  }
  return [
    r.reduce((a, b) => a + b) / r.length,
    g.reduce((a, b) => a + b) / g.length,
    b.reduce((a, b) => a + b) / b.length,
  ];
}

function meanAbsDiff(d1, d2, channels) {
  let sum = 0, count = 0;
  for (let i = 0; i < Math.min(d1.length, d2.length); i += channels) {
    sum += Math.abs(d1[i] - d2[i]) + Math.abs(d1[i+1] - d2[i+1]) + Math.abs(d1[i+2] - d2[i+2]);
    count += 3;
  }
  return sum / count;
}

async function main() {
  console.log('Verifying VR panoramas with drag/W controls...\n');
  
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
      console.error(`✗ Failed: ${error.message}`);
      results.push({ scene: scene.id, error: error.message });
    }
  }
  
  await browser.close();
  
  console.log('\n=== Summary ===');
  const passed = results.filter(r => r.dragPass).length;
  console.log(`Drag test: ${passed}/${results.length} scenes passed (mean abs diff > 10)`);
  console.log('\nFrames saved to /opt/cursor/artifacts/');
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
