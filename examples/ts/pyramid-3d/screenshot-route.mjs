#!/usr/bin/env node
/**
 * Screenshot the pyramid-3d demo at multiple points along the route.
 * Usage: node screenshot-route.mjs
 */

import { chromium } from 'playwright';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdir } from 'fs/promises';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = join(__dirname, '../../../tmp/pyramid-screenshots');

const DESKTOP_VIEWPORT = { width: 1280, height: 720 };
const MOBILE_VIEWPORT = { width: 412, height: 915 };

const POINTS = [
  { name: 'exterior', t: 2, label: 'Exterior approach' },
  { name: 'entrance', t: 5, label: 'North entrance' },
  { name: 'descending-passage', t: 8, label: 'Descending Passage' },
  { name: 'ascending-passage', t: 12, label: 'Ascending Passage' },
  { name: 'grand-gallery', t: 16, label: 'Grand Gallery' },
  { name: 'antechamber', t: 20, label: 'Antechamber' },
  { name: 'kings-chamber-entry', t: 23, label: 'King\'s Chamber entrance' },
  { name: 'kings-chamber', t: 26, label: 'King\'s Chamber interior' },
];

async function screenshot(browser, viewport, suffix) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  
  // Log console messages
  page.on('console', msg => console.log(`${suffix} console:`, msg.text()));
  page.on('pageerror', err => console.error(`${suffix} error:`, err));

  console.log(`\n${suffix}: loading demo...`);
  
  // Retry in case server is still starting
  let loaded = false;
  for (let attempt = 0; attempt < 5 && !loaded; attempt++) {
    try {
      await page.goto('http://localhost:5400/demos/pyramid-3d', {
        waitUntil: 'domcontentloaded',
        timeout: 15000,
      });
      loaded = true;
    } catch (e) {
      console.log(`${suffix}: retry ${attempt + 1}/5...`);
      await page.waitForTimeout(5000);
    }
  }
  if (!loaded) {
    throw new Error('Failed to load demo page after 5 attempts');
  }

  // Wait for canvas element
  await page.waitForSelector('canvas', { state: 'attached', timeout: 15000 });
  console.log(`${suffix}: canvas found`);

  // Force canvas and viewport visible
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const viewport = canvas?.closest('.demo-viewport');
    const stage = canvas?.closest('.demo-stage');
    if (canvas) {
      canvas.style.visibility = 'visible';
      canvas.style.opacity = '1';
      canvas.style.display = 'block';
    }
    if (viewport) viewport.style.visibility = 'visible';
    if (stage) stage.style.visibility = 'visible';
  });

  // Wait for player to be ready
  await page.waitForFunction(() => {
    return window.__motion_player?.frame !== undefined;
  }, { timeout: 30000 });
  console.log(`${suffix}: player ready`);

  // Extra time for rendering
  await page.waitForTimeout(3000);

  for (const point of POINTS) {
    console.log(`${suffix}: ${point.label} (t=${point.t})...`);
    
    // Seek to time by typing in the scrubber or via player API
    await page.evaluate((t) => {
      const player = window.__motion_player;
      if (player && player.frame) {
        player.frame(t, viewport.width, viewport.height, null, null);
      }
    }, point.t);

    await page.waitForTimeout(500); // Let frame render

    const filename = `${point.name}-${suffix}.png`;
    await page.screenshot({
      path: join(OUTPUT_DIR, filename),
      type: 'png',
    });
    console.log(`${suffix}: saved ${filename}`);
  }

  await context.close();
}

async function main() {
  await mkdir(OUTPUT_DIR, { recursive: true });
  
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-webgpu',
      '--disable-gpu',
      '--no-sandbox',
    ],
  });

  try {
    await screenshot(browser, DESKTOP_VIEWPORT, 'desktop');
    await screenshot(browser, MOBILE_VIEWPORT, 'mobile-portrait');
    
    console.log('\n✓ All screenshots saved to', OUTPUT_DIR);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('Screenshot failed:', err);
  process.exit(1);
});
