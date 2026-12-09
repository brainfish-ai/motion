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
  
  console.log(`Navigating to ${url}`);
  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  
  console.log('Waiting 8s for render...');
  await page.waitForTimeout(8000);
  
  // Find canvas and screenshot it
  const canvas = page.locator('canvas').first();
  await canvas.screenshot({ path: outputPath, type: 'png' });
  
  await browser.close();
  console.log(`✓ Saved to ${outputPath}`);
}

async function main() {
  const artifactsDir = '/opt/cursor/artifacts';
  
  console.log('\n=== BEFORE: Production ===\n');
  
  try {
    await captureDemo(
      'https://motionsdk.dev/demos/pip-says-hi?renderer=webgl2',
      `${artifactsDir}/pip-before.png`
    );
  } catch (e) {
    console.error('Pip before failed:', e);
  }
  
  try {
    await captureDemo(
      'https://motionsdk.dev/demos/pip-and-the-little-star?renderer=webgl2',
      `${artifactsDir}/little-star-before.png`
    );
  } catch (e) {
    console.error('Little Star before failed:', e);
  }
  
  console.log('\n=== AFTER: Localhost ===\n');
  
  try {
    await captureDemo(
      'http://localhost:3001/demos/pip-says-hi?renderer=webgl2',
      `${artifactsDir}/pip-after.png`
    );
  } catch (e) {
    console.error('Pip after failed:', e);
  }
  
  try {
    await captureDemo(
      'http://localhost:3001/demos/pip-and-the-little-star?renderer=webgl2',
      `${artifactsDir}/little-star-after.png`
    );
  } catch (e) {
    console.error('Little Star after failed:', e);
  }
}

main();
