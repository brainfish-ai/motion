import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle']
});

// Create a context with video recording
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
await page.waitForSelector('canvas', { state: 'visible', timeout: 15000 });
await page.waitForTimeout(3000);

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
  await page.waitForTimeout(214); // ~1.5s total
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
  await page.waitForTimeout(150); // ~1.5s total
}

// Reset and final pause (2 seconds)
console.log('[8-10s] Reset and final view...');
await page.keyboard.press('r');
await page.waitForTimeout(2000);

console.log('Recording complete, closing context...');
await context.close();

// Find the video file
const videoPath = await page.video().path();
console.log('Video saved to:', videoPath);

await browser.close();
console.log('✓ 10s demo video recorded from docs site');
console.log('Converting to H.264 MP4...');

// Convert to H.264 MP4
import { execSync } from 'child_process';
execSync(`ffmpeg -i "${videoPath}" -c:v libx264 -preset fast -crf 23 -movflags +faststart -y /opt/cursor/artifacts/FINAL-vr-panoramas-10s-demo.mp4`, {
  stdio: 'pipe'
});

const fs = await import('fs');
const stat = fs.statSync('/opt/cursor/artifacts/FINAL-vr-panoramas-10s-demo.mp4');
console.log(`✓ H.264 MP4 created: ${(stat.size / 1024).toFixed(1)} KB`);
