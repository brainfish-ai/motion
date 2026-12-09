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
  
  console.log('  Waiting 8s...');
  await page.waitForTimeout(8000);
  
  const canvas = page.locator('canvas').first();
  await canvas.screenshot({ path: outputPath, type: 'png' });
  
  await browser.close();
  console.log(`  ✓ ${outputPath}`);
}

async function main() {
  const artifactsDir = '/opt/cursor/artifacts';
  
  console.log('\n=== BEFORE (production) ===\n');
  
  await captureDemo(
    'http://localhost:3001/demos/pip?renderer=webgl2',
    `${artifactsDir}/pip-before.png`
  );
  
  await captureDemo(
    'http://localhost:3001/demos/film-little-star?renderer=webgl2',
    `${artifactsDir}/little-star-before.png`
  );
  
  console.log('\n=== AFTER (upgraded) ===\n');
  
  await captureDemo(
    'http://localhost:3001/demos/pip?scene=/demos/pip-upgraded.json&renderer=webgl2',
    `${artifactsDir}/pip-after.png`
  );
  
  await captureDemo(
    'http://localhost:3001/demos/film-little-star?scene=/demos/film-little-star-upgraded.json&renderer=webgl2',
    `${artifactsDir}/little-star-after.png`
  );
  
  console.log('\nDone!');
}

main();
