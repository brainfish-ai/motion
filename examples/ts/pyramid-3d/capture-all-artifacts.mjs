/**
 * FINAL ARTIFACT CAPTURE: 8 route points + 2 Android + fire + beetles video
 */
import { chromium } from 'playwright';
import { execSync } from 'child_process';

const ROUTE_POINTS = [
  { name: 'exterior', t: 0 },
  { name: 'entrance', t: 10 },
  { name: 'descending', t: 20 },
  { name: 'ascending', t: 40 },
  { name: 'gallery-start', t: 60 },
  { name: 'gallery-end', t: 80 },
  { name: 'antechamber', t: 90 },
  { name: 'kings-chamber', t: 110 },
];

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
  
  // === DESKTOP ROUTE POINTS ===
  console.log('\n=== DESKTOP ROUTE FRAMES (1280×720) ===');
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const desktopPage = await desktop.newPage();
  
  desktopPage.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[desktop]:', msg.text());
  });
  
  await desktopPage.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', {
    waitUntil: 'networkidle',
    timeout: 30000,
  });
  
  await desktopPage.waitForSelector('canvas', { timeout: 10000 });
  await desktopPage.waitForTimeout(3000);
  
  // Capture 8 route points by seeking timeline
  for (const point of ROUTE_POINTS) {
    // Seek timeline to t
    await desktopPage.evaluate((t) => {
      const player = window.player;
      if (player && player.seek) {
        player.seek(t);
      }
    }, point.t);
    
    await desktopPage.waitForTimeout(500); // Let frame render
    
    const path = `/opt/cursor/artifacts/route-${point.name}-desktop.png`;
    const screenshot = await desktopPage.screenshot({ path });
    console.log(`✓ route-${point.name}-desktop.png (${screenshot.length} bytes)`);
  }
  
  await desktop.close();
  
  // === ANDROID PORTRAIT (412×915) ===
  console.log('\n=== ANDROID PORTRAIT FRAMES (412×915) ===');
  const android = await browser.newContext({ viewport: { width: 412, height: 915 } });
  const androidPage = await android.newPage();
  
  androidPage.on('console', (msg) => {
    if (msg.type() === 'error') console.error('[android]:', msg.text());
  });
  
  await androidPage.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', {
    waitUntil: 'networkidle',
    timeout: 30000,
  });
  
  await androidPage.waitForSelector('canvas', { timeout: 10000 });
  await androidPage.waitForTimeout(3000);
  
  // Capture 2 key Android frames
  for (const point of [ROUTE_POINTS[2], ROUTE_POINTS[4]]) { // descending, gallery
    await androidPage.evaluate((t) => {
      const player = window.player;
      if (player && player.seek) {
        player.seek(t);
      }
    }, point.t);
    
    await androidPage.waitForTimeout(500);
    
    const path = `/opt/cursor/artifacts/route-${point.name}-android.png`;
    const screenshot = await androidPage.screenshot({ path });
    console.log(`✓ route-${point.name}-android.png (${screenshot.length} bytes)`);
  }
  
  await android.close();
  
  // === FIRE ANIMATION (3 frames) ===
  console.log('\n=== FIRE ANIMATION (3 frames 100ms apart) ===');
  const fire = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const firePage = await fire.newPage();
  
  await firePage.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', {
    waitUntil: 'networkidle',
    timeout: 30000,
  });
  
  await firePage.waitForSelector('canvas', { timeout: 10000 });
  await firePage.waitForTimeout(3000);
  
  // Seek to descending passage where torch is visible
  await firePage.evaluate(() => {
    const player = window.player;
    if (player && player.seek) {
      player.seek(15);
    }
  });
  
  await firePage.waitForTimeout(500);
  
  for (let i = 0; i < 3; i++) {
    const path = `/opt/cursor/artifacts/final-fire-frame-${i}.png`;
    const screenshot = await firePage.screenshot({ path });
    console.log(`✓ final-fire-frame-${i}.png (${screenshot.length} bytes)`);
    if (i < 2) await firePage.waitForTimeout(100);
  }
  
  await fire.close();
  
  // === 10S VIDEO WITH BEETLES ===
  console.log('\n=== 10S WALKING VIDEO (beetles visible) ===');
  const videoContext = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: '/tmp/recordings', size: { width: 1280, height: 720 } },
  });
  
  const videoPage = await videoContext.newPage();
  
  await videoPage.goto('http://localhost:3000/demos/pyramid-3d?renderer=webgl2', {
    waitUntil: 'networkidle',
    timeout: 30000,
  });
  
  await videoPage.waitForSelector('canvas', { timeout: 10000 });
  await videoPage.waitForTimeout(3000);
  
  console.log('Walking forward for 10 seconds...');
  await videoPage.keyboard.down('w');
  await videoPage.waitForTimeout(10000);
  await videoPage.keyboard.up('w');
  
  console.log('Stopping recording...');
  const videoPath = await videoPage.video().path();
  await videoContext.close();
  
  // Convert to mp4
  console.log('\nConverting to beetles-walk-10s.mp4...');
  execSync(`ffmpeg -i ${videoPath} -c:v libx264 -preset fast -crf 23 -y /opt/cursor/artifacts/beetles-walk-10s.mp4`, { stdio: 'pipe' });
  console.log('✓ beetles-walk-10s.mp4');
  
  await browser.close();
  
  console.log('\n✅ ALL ARTIFACTS CAPTURED');
  console.log('- 8 desktop route frames');
  console.log('- 2 Android frames');
  console.log('- 3 fire frames');
  console.log('- 10s beetles video (mp4)');
  
})().catch((err) => {
  console.error('\nFailed:', err);
  process.exit(1);
});
