#!/usr/bin/env node
/**
 * Capture screenshots at key route points - batch mode
 */

import { chromium } from 'playwright';

const OUTPUT_DIR = '/tmp/pyramid-screenshots';
const POINTS = [
  { name: 'exterior', t: 2 },
  { name: 'entrance', t: 5 },
  { name: 'descending', t: 10 },
  { name: 'ascending', t: 15 },
  { name: 'gallery', t: 20 },
  { name: 'antechamber', t: 25 },
  { name: 'kings-entry', t: 28 },
  { name: 'kings-interior', t: 32 },
];

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=swiftshader', '--disable-gpu', '--no-sandbox'],
  });

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 720 },
    { name: 'mobile-portrait', width: 412, height: 915 },
  ]) {
    console.log(`\n${viewport.name}: loading...`);
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    
    await page.goto('http://localhost:5400/demos/pyramid-3d', { 
      waitUntil: 'networkidle',
      timeout: 30000 
    });
    
    console.log(`${viewport.name}: page loaded, waiting for initial render...`);
    await page.waitForTimeout(8000);
    
    for (const point of POINTS) {
      console.log(`${viewport.name}: capturing ${point.name} (t=${point.t})...`);
      
      // Seek timeline by injecting time
      await page.evaluate((t) => {
        const player = window.__motion_player;
        if (player && typeof player.seek === 'function') {
          player.seek(t);
        }
      }, point.t);
      
      await page.waitForTimeout(500);
      
      const filename = `${point.name}-${viewport.name}.png`;
      await page.screenshot({ path: `${OUTPUT_DIR}/${filename}` });
      console.log(`${viewport.name}: saved ${filename}`);
    }
    
    await context.close();
  }

  await browser.close();
  console.log(`\n✓ All screenshots saved to ${OUTPUT_DIR}`);
}

main().catch(console.error);
