import playwright from 'playwright';
import fs from 'fs/promises';
import path from 'path';

const outputDir = './screenshots';
await fs.mkdir(outputDir, { recursive: true });

const baseUrl = 'http://localhost:5173/vr-panoramas.html';

console.log('Launching browser for cardboard screenshot...');
const browser = await playwright.chromium.launch({
  headless: true,
  args: ['--use-gl=swiftshader']
});

// Mobile viewport with touch device to trigger isMobile
const page = await browser.newPage({
  viewport: { width: 412, height: 915 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Mobile Safari/537.36'
});

await page.goto(baseUrl);
await page.waitForTimeout(3000);

// Click cardboard button (should be visible on mobile)
await page.click('#cardboard');
await page.waitForTimeout(1000);
await page.screenshot({ path: path.join(outputDir, 'cardboard-sbs.png') });

console.log('✅ Cardboard screenshot captured');

await browser.close();
