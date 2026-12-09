import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle']
});

const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: {
    dir: '/tmp/playwright-videos/',
    size: { width: 1280, height: 720 }
  }
});

const page = await context.newPage();

console.log('Recording 10s VR panoramas demo from docs site...');
await page.goto('http://localhost:5400/demos/vr-panoramas');
await page.waitForSelector('canvas', { state: 'attached', timeout: 20000 });
await page.waitForTimeout(8000); // Let GLBs fully load

// 10-second demonstration: look around + head translation showing parallax
console.log('Starting 10-second demo sequence...');

// Slow pan right (3 seconds)
console.log('[0-3s] Panning right...');
for (let i = 0; i < 15; i++) {
  await page.mouse.move(640 + i * 30, 360);
  await page.waitForTimeout(200);
}

// Move head left showing parallax (1.5 seconds)
console.log('[3-4.5s] Moving head left for parallax...');
for (let i = 0; i < 7; i++) {
  await page.keyboard.press('a');
  await page.waitForTimeout(214);
}

// Pan back left (2 seconds)
console.log('[4.5-6.5s] Panning back left...');
for (let i = 0; i < 10; i++) {
  await page.mouse.move(1090 - i * 30, 360);
  await page.waitForTimeout(200);
}

// Move head right showing parallax (1.5 seconds)
console.log('[6.5-8s] Moving head right for parallax...');
for (let i = 0; i < 10; i++) {
  await page.keyboard.press('d');
  await page.waitForTimeout(150);
}

// Reset and final pause (2 seconds)
console.log('[8-10s] Reset and final view...');
await page.keyboard.press('r');
await page.waitForTimeout(2000);

console.log('Recording complete, closing context...');
await context.close();

const videoPath = await page.video().path();
console.log('Video saved to:', videoPath);

await browser.close();
console.log('✓ Video recorded, converting to H.264...');

import { execSync } from 'child_process';
execSync(`ffmpeg -i "${videoPath}" -c:v libx264 -preset fast -crf 23 -movflags +faststart -y /opt/cursor/artifacts/VERIFIED-vr-panoramas-10s.mp4`, {
  stdio: 'pipe'
});

import { statSync } from 'fs';
const stat = statSync('/opt/cursor/artifacts/VERIFIED-vr-panoramas-10s.mp4');
console.log(`✓ H.264 MP4 created: ${(stat.size / 1024).toFixed(1)} KB`);
