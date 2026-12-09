#!/usr/bin/env node
/**
 * Simple screenshot - just capture whatever renders without waiting for player
 */

import { chromium } from 'playwright';

const OUTPUT_DIR = '/tmp/pyramid-screenshots';

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=swiftshader', '--disable-gpu', '--no-sandbox'],
  });

  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  
  const page = await context.newPage();
  
  // Capture console messages
  page.on('console', msg => console.log('[BROWSER]', msg.type(), msg.text()));
  page.on('pageerror', error => console.log('[PAGE ERROR]', error.message));
  
  console.log('Loading...');
  await page.goto('http://localhost:5400/demos/pyramid-3d', { waitUntil: 'domcontentloaded', timeout: 30000 });
  
  console.log('Waiting 15s for any rendering...');
  await page.waitForTimeout(15000);
  
  console.log('Capturing screenshot...');
  await page.screenshot({ path: `${OUTPUT_DIR}/test-desktop.png`, fullPage: false });
  
  console.log('Done. Saved to', `${OUTPUT_DIR}/test-desktop.png`);
  
  await browser.close();
}

main().catch(console.error);
