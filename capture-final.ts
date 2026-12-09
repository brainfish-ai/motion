import { chromium } from 'playwright';

const CHROME_FLAGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--disable-gpu-sandbox',
  '--disable-dev-shm-usage',
];

async function captureDemo(url: string, outputPath: string) {
  const browser = await chromium.launch({ headless: true, args: CHROME_FLAGS });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  
  console.log(`→ ${url}`);
  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  
  // Wait for canvas to be visible
  console.log('  Waiting for canvas...');
  const canvas = page.locator('canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  
  console.log('  Waiting 8s for render...');
  await page.waitForTimeout(8000);
  
  // Take screenshot
  await canvas.screenshot({ path: outputPath, type: 'png' });
  
  await browser.close();
  console.log(`  ✓ ${outputPath}`);
}

async function main() {
  const artifactsDir = '/opt/cursor/artifacts';
  
  console.log('\n=== BEFORE: Original demos ===\n');
  
  try {
    await captureDemo(
      'http://localhost:3001/demos/pip.html?renderer=webgl2',
      `${artifactsDir}/pip-before.png`
    );
  } catch (e) {
    console.error('Pip before failed:', (e as Error).message);
  }
  
  try {
    await captureDemo(
      'http://localhost:3001/demos/film-little-star.html?renderer=webgl2',
      `${artifactsDir}/little-star-before.png`
    );
  } catch (e) {
    console.error('Little Star before failed:', (e as Error).message);
  }
  
  console.log('\nDone!');
}

main();
