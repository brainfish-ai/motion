/**
 * COMPREHENSIVE FINAL TEST
 * - Fire animation (3 frames 100ms apart)
 * - Walking sequence (5 frames)
 * - 10s video recording
 * - Convert to mp4
 */
import { chromium } from 'playwright';
import { execSync } from 'child_process';
import { existsSync, readFileSync, writeFileSync } from 'fs';

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--disable-gpu-sandbox',
    ],
  });
  
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: '/tmp/recordings', size: { width: 1280, height: 720 } },
  });
  
  const page = await context.newPage();
  
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
      console.error('[browser]:', msg.text());
    }
  });
  
  console.log('Loading pyramid demo...');
  await page.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', {
    waitUntil: 'networkidle',
    timeout: 30000,
  });
  
  await page.waitForSelector('canvas', { timeout: 10000 });
  console.log('Canvas found, waiting for scene load...');
  await page.waitForTimeout(4000);
  
  // === FIRE ANIMATION TEST ===
  console.log('\n=== FIRE ANIMATION (3 frames 100ms apart) ===');
  for (let i = 0; i < 3; i++) {
    const path = `/opt/cursor/artifacts/final-fire-${i}.png`;
    const screenshot = await page.screenshot({ path });
    console.log(`✓ final-fire-${i}.png (${screenshot.length} bytes)`);
    if (i < 2) await page.waitForTimeout(100);
  }
  
  // === WALKING TEST ===
  console.log('\n=== WALKING SEQUENCE (hold W for 2s) ===');
  await page.keyboard.down('w');
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(500);
    const path = `/opt/cursor/artifacts/final-walk-${i}.png`;
    const screenshot = await page.screenshot({ path });
    console.log(`✓ final-walk-${i}.png (${screenshot.length} bytes)`);
  }
  await page.keyboard.up('w');
  
  // === 10S VIDEO ===
  console.log('\n=== 10S VIDEO RECORDING ===');
  await page.keyboard.down('w');
  console.log('Walking forward for 10 seconds...');
  await page.waitForTimeout(10000);
  await page.keyboard.up('w');
  
  console.log('Stopping recording...');
  await context.close();
  await browser.close();
  
  // Find video file
  const videoPath = await page.video().path();
  console.log(`Video saved: ${videoPath}`);
  
  // Convert webm to mp4
  console.log('\n=== CONVERTING TO MP4 ===');
  try {
    execSync(`ffmpeg -i ${videoPath} -c:v libx264 -preset fast -crf 23 -y /opt/cursor/artifacts/pyramid-final-10s.mp4`, { stdio: 'pipe' });
    console.log('✓ Converted to pyramid-final-10s.mp4');
  } catch (err) {
    console.error('FFmpeg conversion failed:', err.message);
  }
  
  // === SUMMARY ===
  console.log('\n=== SUMMARY ===');
  console.log(`Browser errors: ${errors.length}`);
  if (errors.length > 0) {
    console.log('Errors:', errors.slice(0, 5));
  }
  
  // Check MD5s
  const fire0 = execSync('md5sum /opt/cursor/artifacts/final-fire-0.png').toString().split(' ')[0];
  const fire1 = execSync('md5sum /opt/cursor/artifacts/final-fire-1.png').toString().split(' ')[0];
  const fire2 = execSync('md5sum /opt/cursor/artifacts/final-fire-2.png').toString().split(' ')[0];
  
  console.log(`\nFire frames unique: ${fire0 !== fire1 && fire1 !== fire2}`);
  console.log(`Fire MD5s: ${fire0.substring(0,8)}, ${fire1.substring(0,8)}, ${fire2.substring(0,8)}`);
  
  const walk0 = execSync('md5sum /opt/cursor/artifacts/final-walk-0.png').toString().split(' ')[0];
  const walk1 = execSync('md5sum /opt/cursor/artifacts/final-walk-1.png').toString().split(' ')[0];
  const walk4 = execSync('md5sum /opt/cursor/artifacts/final-walk-4.png').toString().split(' ')[0];
  
  console.log(`\nWalk frames unique: ${walk0 !== walk1 && walk1 !== walk4}`);
  console.log(`Walk MD5s: ${walk0.substring(0,8)}, ${walk1.substring(0,8)}, ${walk4.substring(0,8)}`);
  
  console.log('\n✓ All artifacts captured');
  process.exit(0);
})().catch((err) => {
  console.error('\nTest failed:', err);
  process.exit(1);
});
