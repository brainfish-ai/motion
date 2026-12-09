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
  
  // Force canvas visible
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (canvas) {
      canvas.style.visibility = 'visible';
      canvas.style.display = 'block';
    }
  });
  
  console.log('  Waiting 10s for render...');
  await page.waitForTimeout(10000);
  
  // Screenshot the canvas
  const canvas = page.locator('canvas').first();
  await canvas.screenshot({ path: outputPath, type: 'png' });
  
  await browser.close();
  console.log(`  ✓ ${outputPath}`);
}

async function main() {
  const dir = '/opt/cursor/artifacts';
  
  console.log('\n=== BEFORE: Original ===\n');
  
  await captureDemo(
    'http://localhost:3001/demos/pip.html?renderer=webgl2',
    `${dir}/pip-before.png`
  );
  
  await captureDemo(
    'http://localhost:3001/demos/film-little-star.html?renderer=webgl2',
    `${dir}/little-star-before.png`
  );
  
  console.log('\nDone! Now checking concepts...');
}

main();
