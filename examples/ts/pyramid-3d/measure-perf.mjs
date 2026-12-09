#!/usr/bin/env node
/**
 * Measure rendering performance
 */

import { chromium } from 'playwright';

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=swiftshader', '--disable-gpu', '--no-sandbox'],
  });

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  
  await page.goto('http://localhost:5400/demos/pyramid-3d', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(10000);
  
  const metrics = await page.evaluate(() => {
    const player = window.__motion_player;
    if (!player) return { error: 'Player not found' };
    
    // Try to get WebGL stats
    const canvas = document.querySelector('canvas');
    const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
    
    return {
      playerExists: !!player,
      canvasSize: canvas ? `${canvas.width}×${canvas.height}` : 'N/A',
      glContext: gl ? 'WebGL' + (gl instanceof WebGL2RenderingContext ? '2' : '') : 'N/A',
    };
  });
  
  console.log('Performance metrics:');
  console.log(JSON.stringify(metrics, null, 2));
  
  await browser.close();
}

main().catch(console.error);
