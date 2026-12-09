import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle']
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

await page.goto('http://localhost:5400/demos/vr-panoramas');
await page.waitForTimeout(8000);

// Wait for canvas to be visible
const canvas = await page.waitForSelector('canvas', { timeout: 10000 });
if (canvas) {
  console.log('Canvas found, capturing screenshots...');
  
  // Capture poster frame (center view of King's Chamber)
  await page.screenshot({ path: '/agent/repos/motion/apps/docs/public/renders/demos/vr-panoramas-poster.png' });
  console.log('Poster captured');
  
  // Capture center view for proof
  await page.screenshot({ path: '/opt/cursor/artifacts/docs-center.png' });
  
  // Move head left with WASD
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('a');
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: '/opt/cursor/artifacts/docs-left.png' });
  console.log('Left captured');
  
  // Move head right
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('d');
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: '/opt/cursor/artifacts/docs-right.png' });
  console.log('Right captured');
  
  // Reset and capture scene 1
  await page.keyboard.press('r');
  await page.waitForTimeout(500);
  await page.screenshot({ path: '/opt/cursor/artifacts/docs-scene1-kings-chamber.png' });
  console.log('Scene 1 captured');
}

await browser.close();
console.log('All docs screenshots captured');
