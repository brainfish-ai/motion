/**
 * TEST STEP A: Check if limestone is now beige (not red/green)
 */
import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  
  await page.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForSelector('canvas', { timeout: 10000 });
  await page.waitForTimeout(3000);
  
  // Seek to descending passage
  await page.evaluate(() => {
    if (window.player && window.player.seek) window.player.seek(20);
  });
  await page.waitForTimeout(500);
  
  await page.screenshot({ path: '/opt/cursor/artifacts/step-a-uvs-fixed.png' });
  console.log('✓ step-a-uvs-fixed.png captured');
  console.log('CHECK: Are walls beige/tan limestone (not red/green)?');
  
  await browser.close();
})();
