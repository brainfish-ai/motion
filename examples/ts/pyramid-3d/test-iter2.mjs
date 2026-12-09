/**
 * ITERATION 2: Check camera position, torch visibility, lighting improvements
 */
import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--disable-gpu-sandbox',
    ],
  });
  
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[error]:', msg.text());
  });
  
  console.log('Loading pyramid demo...');
  await page.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', {
    waitUntil: 'networkidle',
    timeout: 30000,
  });
  
  await page.waitForSelector('canvas', { timeout: 10000 });
  await page.waitForTimeout(4000); // Let scene load and render
  
  console.log('Capturing iteration 2 frame...');
  const screenshot = await page.screenshot({ path: '/opt/cursor/artifacts/iter2-test.png' });
  console.log(`✓ iter2-test.png (${screenshot.length} bytes)`);
  
  await browser.close();
})().catch((err) => {
  console.error('Failed:', err);
  process.exit(1);
});
