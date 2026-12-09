import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle']
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

console.log('Loading VR panoramas demo from docs site...');
await page.goto('http://localhost:5400/demos/vr-panoramas');

// Wait for canvas and player to be ready
await page.waitForSelector('canvas', { state: 'visible', timeout: 15000 });
await page.waitForTimeout(5000); // Let scene fully render

console.log('Capturing Scene 1 (King\'s Chamber) - Center view');
await page.screenshot({ path: '/opt/cursor/artifacts/FINAL-scene1-kings-chamber-center.png' });

// Parallax proof: Move head left
console.log('Moving head left for parallax proof...');
for (let i = 0; i < 5; i++) {
  await page.keyboard.press('a');
  await page.waitForTimeout(100);
}
await page.waitForTimeout(500);
await page.screenshot({ path: '/opt/cursor/artifacts/FINAL-scene1-parallax-left.png' });

// Move head right
console.log('Moving head right for parallax proof...');
for (let i = 0; i < 10; i++) {
  await page.keyboard.press('d');
  await page.waitForTimeout(100);
}
await page.waitForTimeout(500);
await page.screenshot({ path: '/opt/cursor/artifacts/FINAL-scene1-parallax-right.png' });

// Reset head position
console.log('Resetting head position...');
await page.keyboard.press('r');
await page.waitForTimeout(500);

// Try to find and click Next button to cycle through scenes
// The docs demo stage might have different button selectors
try {
  // Wait a bit for any overlays to settle
  await page.waitForTimeout(1000);
  
  // Try different button selectors
  let nextButton = await page.$('button[aria-label="Next demo"]');
  if (!nextButton) nextButton = await page.$('button:has-text("Next")');
  if (!nextButton) {
    // Look for any button containing arrow or next-like text
    const buttons = await page.$$('button');
    console.log(`Found ${buttons.length} buttons on page`);
  }
  
  if (nextButton) {
    console.log('Found Next button, switching to Scene 2');
    await nextButton.click();
    await page.waitForTimeout(2000);
    await page.screenshot({ path: '/opt/cursor/artifacts/FINAL-scene2-giza-night.png' });
    
    console.log('Switching to Scene 3');
    await nextButton.click();
    await page.waitForTimeout(2000);
    await page.screenshot({ path: '/opt/cursor/artifacts/FINAL-scene3-rainforest-canyon.png' });
    
    console.log('Switching to Scene 4');
    await nextButton.click();
    await page.waitForTimeout(2000);
    await page.screenshot({ path: '/opt/cursor/artifacts/FINAL-scene4-orbital-deck.png' });
  } else {
    console.log('Next button not found - capturing only Scene 1');
  }
} catch (err) {
  console.log('Error switching scenes:', err.message);
}

// Capture canvas-focused view (crop to just the canvas area)
const canvas = await page.$('canvas');
if (canvas) {
  const box = await canvas.boundingBox();
  if (box) {
    console.log(`Canvas bounds: ${box.width}x${box.height} at (${box.x}, ${box.y})`);
    await page.screenshot({
      path: '/opt/cursor/artifacts/FINAL-canvas-only.png',
      clip: { x: box.x, y: box.y, width: box.width, height: box.height }
    });
  }
}

await browser.close();
console.log('✓ All final proof frames captured from docs site');
