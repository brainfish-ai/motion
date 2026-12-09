import playwright from 'playwright';

const baseUrl = 'http://localhost:5173/vr-panoramas.html';

const browser = await playwright.chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 412, height: 915 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36'
});

page.on('console', msg => console.log('PAGE LOG:', msg.text()));
page.on('pageerror', error => console.log('PAGE ERROR:', error.message));

await page.goto(baseUrl);
await page.waitForTimeout(3000);

const isMobileDetected = await page.evaluate(() => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));
const cardboardVisible = await page.evaluate(() => !document.querySelector('#cardboard').classList.contains('hidden'));
const statusText = await page.evaluate(() => document.querySelector('#status').textContent);

console.log('isMobile detected:', isMobileDetected);
console.log('Cardboard button visible:', cardboardVisible);
console.log('Status:', statusText);

await browser.close();
