#!/usr/bin/env node
/**
 * Test LIVE rendering with walking and fire animation proof.
 * Forces WebGL2, captures actual canvas pixels, drives keyboard for walking.
 */

import { chromium } from 'playwright';
import { writeFile } from 'fs/promises';

const OUTPUT_DIR = '/opt/cursor/artifacts';

async function captureFrame(page, name) {
  const canvas = await page.locator('canvas').first();
  const screenshot = await canvas.screenshot({ type: 'png' });
  await writeFile(`${OUTPUT_DIR}/${name}.png`, screenshot);
  return screenshot.length;
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--disable-gpu-sandbox',
      '--no-sandbox',
    ],
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: {
      dir: '/tmp/recordings',
      size: { width: 1280, height: 720 },
    },
  });
  
  const page = await context.newPage();
  
  // Log all console messages
  page.on('console', msg => {
    const type = msg.type();
    if (type === 'error' || type === 'warning') {
      console.log(`[browser ${type}]:`, msg.text());
    }
  });
  
  page.on('pageerror', err => console.error('[browser error]:', err));
  
  console.log('Loading page with WebGL2 forced...');
  await page.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', {
    waitUntil: 'networkidle',
    timeout: 60000,
  });
  
  console.log('Waiting for canvas...');
  await page.waitForSelector('canvas', { state: 'visible', timeout: 30000 });
  
  console.log('Waiting for scene to load and render...');
  await page.waitForTimeout(10000);
  
  // Check for errors
  const errors = await page.evaluate(() => {
    const issues = [];
    if (document.querySelector('[data-nextjs-dialog-overlay]')) {
      issues.push('Next.js error overlay present');
    }
    return issues;
  });
  
  if (errors.length > 0) {
    console.error('Page has issues:', errors);
    throw new Error('Cannot proceed with errors present');
  }
  
  console.log('\n=== TEST 1: Fire Animation (3 frames 100ms apart) ===');
  const fireBytes = [];
  for (let i = 0; i < 3; i++) {
    const bytes = await captureFrame(page, `fire-frame-${i}`);
    fireBytes.push(bytes);
    console.log(`Captured fire-frame-${i}.png (${bytes} bytes)`);
    await page.waitForTimeout(100);
  }
  
  // Verify frames differ
  const allSame = fireBytes.every(b => b === fireBytes[0]);
  if (allSame) {
    console.error('⚠️  WARNING: All fire frames are identical!');
  } else {
    console.log('✓ Fire frames differ (animation working)');
  }
  
  console.log('\n=== TEST 2: Walking Forward (hold W for 2s) ===');
  await page.keyboard.down('KeyW');
  
  for (let i = 0; i < 5; i++) {
    const bytes = await captureFrame(page, `walk-frame-${i}`);
    console.log(`Captured walk-frame-${i}.png (${bytes} bytes)`);
    await page.waitForTimeout(400);
  }
  
  await page.keyboard.up('KeyW');
  console.log('✓ Walk sequence captured');
  
  console.log('\n=== TEST 3: 10s Recording of Walking ===');
  console.log('Walking forward for 10 seconds...');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(10000);
  await page.keyboard.up('KeyW');
  
  console.log('Stopping recording...');
  await context.close();
  
  // Wait for video to finish encoding
  await page.waitForTimeout(2000);
  
  const videoPath = await page.video().path();
  console.log(`✓ Video saved: ${videoPath}`);
  
  await browser.close();
  
  console.log('\n=== TESTS COMPLETE ===');
  console.log(`Fire frames: ${OUTPUT_DIR}/fire-frame-*.png`);
  console.log(`Walk frames: ${OUTPUT_DIR}/walk-frame-*.png`);
  console.log(`Video: ${videoPath}`);
}

main().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
