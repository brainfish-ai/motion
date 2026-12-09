import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const CHROME_FLAGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--disable-gpu-sandbox',
  '--disable-dev-shm-usage',
];

async function captureDemo(url: string, outputPath: string) {
  const requests: string[] = [];
  const browser = await chromium.launch({ headless: true, args: CHROME_FLAGS });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  
  page.on('request', req => {
    if (req.url().includes('tex/') || req.url().includes('.jpg') || req.url().includes('.png')) {
      requests.push(`REQUEST: ${req.url()}`);
    }
  });
  
  page.on('response', res => {
    if (res.url().includes('tex/') || (res.url().includes('.jpg') || res.url().includes('.png'))) {
      requests.push(`RESPONSE ${res.status()}: ${res.url()}`);
    }
  });
  
  console.log(`→ ${url}`);
  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  
  await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (c) { c.style.visibility = 'visible'; c.style.display = 'block'; }
  });
  
  console.log('  Waiting 10s...');
  await page.waitForTimeout(10000);
  
  await page.locator('canvas').first().screenshot({ path: outputPath, type: 'png' });
  
  await browser.close();
  console.log(`  ✓ ${outputPath}`);
  
  return requests;
}

async function main() {
  const pipRequests = await captureDemo(
    'http://localhost:3001/demos/pip.html?renderer=webgl2',
    '/opt/cursor/artifacts/pip-network-test.png'
  );
  
  console.log('\n=== Pip Texture Requests ===');
  if (pipRequests.length === 0) {
    console.log('❌ NO TEXTURE REQUESTS - textures not being loaded!');
  } else {
    pipRequests.forEach(r => console.log(r));
  }
  
  writeFileSync('/opt/cursor/artifacts/pip-network-log.txt', pipRequests.join('\n'));
}

main();
