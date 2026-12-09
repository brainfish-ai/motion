import playwright from 'playwright';

const browser = await playwright.chromium.launch({
  headless: true,
  args: [
    '--use-angle=swiftshader',
    '--use-gl=angle',
    '--disable-dev-shm-usage',
    '--no-sandbox'
  ]
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

page.on('console', msg => console.log(`[${msg.type()}] ${msg.text()}`));

await page.goto('http://localhost:4173/test_webgl_simple.html');
await page.waitForTimeout(2000);

const info = await page.evaluate(() => document.getElementById('info').textContent);
console.log('\n=== Page Info ===');
console.log(info);

await page.screenshot({ path: '/tmp/simple-webgl-test.png' });
console.log('\nScreenshot saved to /tmp/simple-webgl-test.png');

await browser.close();
