import { chromium } from 'playwright';
import { promises as fs } from 'fs';
import path from 'path';

const outputDir = '/agent/repos/motion/apps/playground/screenshots';
const baseUrl = 'http://localhost:5173/vr-panoramas.html';

await fs.mkdir(outputDir, { recursive: true });

console.log('Launching browser...');
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=swiftshader', '--disable-gpu']
});

// Desktop screenshots at 1280x720
console.log('\n1. Desktop screenshots (1280x720)...');
const desktopPage = await browser.newPage({
  viewport: { width: 1280, height: 720 }
});

await desktopPage.goto(baseUrl);
await desktopPage.waitForTimeout(2000); // Wait for scene to load

// Center view
console.log('  - Center view');
await desktopPage.screenshot({ path: path.join(outputDir, 'desktop-center.png') });

// Look left (simulate drag)
console.log('  - Left view');
await desktopPage.mouse.move(640, 360);
await desktopPage.mouse.down();
await desktopPage.mouse.move(300, 360, { steps: 10 });
await desktopPage.mouse.up();
await desktopPage.waitForTimeout(500);
await desktopPage.screenshot({ path: path.join(outputDir, 'desktop-left.png') });

// Look right
console.log('  - Right view');
await desktopPage.mouse.move(640, 360);
await desktopPage.mouse.down();
await desktopPage.mouse.move(980, 360, { steps: 10 });
await desktopPage.mouse.up();
await desktopPage.waitForTimeout(500);
await desktopPage.screenshot({ path: path.join(outputDir, 'desktop-right.png') });

// Look up
console.log('  - Up view');
await desktopPage.mouse.move(640, 360);
await desktopPage.mouse.down();
await desktopPage.mouse.move(640, 200, { steps: 10 });
await desktopPage.mouse.up();
await desktopPage.waitForTimeout(500);
await desktopPage.screenshot({ path: path.join(outputDir, 'desktop-up.png') });

// Look down
console.log('  - Down view');
await desktopPage.mouse.move(640, 360);
await desktopPage.mouse.down();
await desktopPage.mouse.move(640, 520, { steps: 10 });
await desktopPage.mouse.up();
await desktopPage.waitForTimeout(500);
await desktopPage.screenshot({ path: path.join(outputDir, 'desktop-down.png') });

await desktopPage.close();

// Mobile portrait screenshots at 412x915 (Pixel 5)
console.log('\n2. Mobile portrait (412x915)...');
const mobilePage = await browser.newPage({
  viewport: { width: 412, height: 915 },
  isMobile: true,
  hasTouch: true
});

await mobilePage.goto(baseUrl);
await mobilePage.waitForTimeout(2000);

console.log('  - Portrait view');
await mobilePage.screenshot({ path: path.join(outputDir, 'mobile-portrait.png') });

// Simulate touch drag
await mobilePage.touchscreen.tap(206, 457);
await mobilePage.waitForTimeout(200);
await mobilePage.touchscreen.tap(100, 457);
await mobilePage.waitForTimeout(500);
await mobilePage.screenshot({ path: path.join(outputDir, 'mobile-dragged.png') });

await mobilePage.close();

// Scene switching
console.log('\n3. Scene switching...');
const switchPage = await browser.newPage({
  viewport: { width: 1280, height: 720 }
});

await switchPage.goto(baseUrl);
await switchPage.waitForTimeout(2000);

// Click next button
console.log('  - Scene 2');
await switchPage.click('#next');
await switchPage.waitForTimeout(1000);
await switchPage.screenshot({ path: path.join(outputDir, 'scene2.png') });

console.log('  - Scene 3');
await switchPage.click('#next');
await switchPage.waitForTimeout(1000);
await switchPage.screenshot({ path: path.join(outputDir, 'scene3.png') });

await switchPage.close();

// Cardboard mode
console.log('\n4. Cardboard mode...');
const cardboardPage = await browser.newPage({
  viewport: { width: 1280, height: 720 }
});

await cardboardPage.goto(baseUrl);
await cardboardPage.waitForTimeout(2000);

// Enable cardboard mode
await cardboardPage.click('#cardboard');
await cardboardPage.waitForTimeout(1000);
await cardboardPage.screenshot({ path: path.join(outputDir, 'cardboard-sbs.png') });

await cardboardPage.close();

await browser.close();

console.log('\n✅ All screenshots captured in:', outputDir);
console.log('\nScreenshot list:');
const files = await fs.readdir(outputDir);
for (const file of files.sort()) {
  const stats = await fs.stat(path.join(outputDir, file));
  console.log(`  - ${file} (${(stats.size / 1024).toFixed(1)} KB)`);
}
