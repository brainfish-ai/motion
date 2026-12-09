/**
 * ITERATION 1: Test texture loading and basic lighting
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
  
  // Log errors
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[browser error]:', msg.text());
  });
  
  console.log('Loading page with WebGL2...');
  await page.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', {
    waitUntil: 'networkidle',
    timeout: 30000,
  });
  
  // Wait for canvas
  console.log('Waiting for canvas...');
  await page.waitForSelector('canvas', { timeout: 10000 });
  await page.waitForTimeout(3000); // Let it render
  
  // Capture frame
  console.log('Capturing test frame...');
  const screenshot = await page.screenshot({ path: '/opt/cursor/artifacts/iter1-test.png' });
  console.log(`✓ Captured iter1-test.png (${screenshot.length} bytes)`);
  
  await browser.close();
  console.log('Test complete');
})().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
