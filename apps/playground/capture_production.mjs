import playwright from 'playwright';
import fs from 'fs/promises';
import path from 'path';

const outputDir = '/opt/cursor/artifacts';
await fs.mkdir(outputDir, { recursive: true });

const baseUrl = 'http://localhost:4173/vr-panoramas.html';

console.log('Launching browser with WebGL2/SwiftShader...');
const browser = await playwright.chromium.launch({
  headless: true,
  args: [
    '--use-gl=swiftshader',
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan'
  ]
});

// 1. Desktop screenshots - all 4 scenes at 1280x720
console.log('\n1. Desktop screenshots (1280x720) - All 4 scenes...');
const desktopPage = await browser.newPage({
  viewport: { width: 1280, height: 720 }
});

await desktopPage.goto(baseUrl);
await desktopPage.waitForTimeout(3000); // Wait for scene to load

// Scene 1: King's Chamber
console.log('  - Scene 1: King\'s Chamber');
await desktopPage.screenshot({ path: path.join(outputDir, 'scene1-kings-chamber.png') });

// Scene 2: Giza at Night
console.log('  - Scene 2: Giza at Night');
await desktopPage.click('#next');
await desktopPage.waitForTimeout(1000);
await desktopPage.screenshot({ path: path.join(outputDir, 'scene2-giza-night.png') });

// Scene 3: Rainforest Canyon
console.log('  - Scene 3: Rainforest Canyon');
await desktopPage.click('#next');
await desktopPage.waitForTimeout(1000);
await desktopPage.screenshot({ path: path.join(outputDir, 'scene3-rainforest.png') });

// Scene 4: Orbital Deck
console.log('  - Scene 4: Orbital Deck');
await desktopPage.click('#next');
await desktopPage.waitForTimeout(1000);
await desktopPage.screenshot({ path: path.join(outputDir, 'scene4-orbital-deck.png') });

await desktopPage.close();

// 2. Android portrait screenshot
console.log('\n2. Android portrait (412x915)...');
const androidPage = await browser.newPage({
  viewport: { width: 412, height: 915 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Mobile Safari/537.36'
});

await androidPage.goto(baseUrl);
await androidPage.waitForTimeout(3000);
await androidPage.screenshot({ path: path.join(outputDir, 'android-portrait.png') });
await androidPage.close();

// 3. Cardboard side-by-side stereo
console.log('\n3. Cardboard side-by-side stereo...');
const cardboardPage = await browser.newPage({
  viewport: { width: 412, height: 915 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36'
});

await cardboardPage.goto(baseUrl);
await cardboardPage.waitForTimeout(3000);
await cardboardPage.click('#cardboard');
await cardboardPage.waitForTimeout(1000);
await cardboardPage.screenshot({ path: path.join(outputDir, 'cardboard-stereo.png') });
await cardboardPage.close();

// 4. Parallax pair - camera offset showing near objects move relative to far
console.log('\n4. Parallax proof - camera offset pair...');
const parallaxPage = await browser.newPage({
  viewport: { width: 1280, height: 720 }
});

await parallaxPage.goto(baseUrl);
await parallaxPage.waitForTimeout(3000);

// Center position
await parallaxPage.screenshot({ path: path.join(outputDir, 'parallax-center.png') });

// Move mouse to trigger parallax offset (simulating head movement)
await parallaxPage.mouse.move(1000, 360); // Right side of screen
await parallaxPage.waitForTimeout(500);
await parallaxPage.screenshot({ path: path.join(outputDir, 'parallax-offset.png') });

await parallaxPage.close();

// 5. 10-second video recording
console.log('\n5. Recording 10s video: looking around + switching scenes...');
const videoPage = await browser.newPage({
  viewport: { width: 1280, height: 720 },
  recordVideo: {
    dir: '/tmp/vr-pano-recordings',
    size: { width: 1280, height: 720 }
  }
});

await videoPage.goto(baseUrl);
await videoPage.waitForTimeout(2000);

// Look around by dragging
await videoPage.mouse.move(640, 360);
await videoPage.mouse.down();
await videoPage.mouse.move(800, 360, { steps: 20 }); // Pan right
await videoPage.waitForTimeout(500);
await videoPage.mouse.move(400, 360, { steps: 20 }); // Pan left
await videoPage.waitForTimeout(500);
await videoPage.mouse.move(640, 200, { steps: 20 }); // Look up
await videoPage.waitForTimeout(500);
await videoPage.mouse.move(640, 500, { steps: 20 }); // Look down
await videoPage.mouse.up();
await videoPage.waitForTimeout(500);

// Switch to next scene
await videoPage.click('#next');
await videoPage.waitForTimeout(1500);

// Look around scene 2
await videoPage.mouse.move(640, 360);
await videoPage.mouse.down();
await videoPage.mouse.move(500, 360, { steps: 15 });
await videoPage.waitForTimeout(500);
await videoPage.mouse.move(780, 360, { steps: 15 });
await videoPage.mouse.up();
await videoPage.waitForTimeout(500);

// Switch to scene 3
await videoPage.click('#next');
await videoPage.waitForTimeout(1500);

// Final look around
await videoPage.mouse.move(640, 360);
await videoPage.mouse.down();
await videoPage.mouse.move(800, 300, { steps: 15 });
await videoPage.mouse.up();
await videoPage.waitForTimeout(1000);

await videoPage.close();

// Wait for video to finish encoding
await new Promise(resolve => setTimeout(resolve, 2000));

// Copy the video file
const videoFiles = await fs.readdir('/tmp/vr-pano-recordings');
const videoFile = videoFiles.find(f => f.endsWith('.webm'));
if (videoFile) {
  await fs.copyFile(
    path.join('/tmp/vr-pano-recordings', videoFile),
    path.join(outputDir, 'vr-panoramas-demo.webm')
  );
  console.log('  ✅ Video saved as vr-panoramas-demo.webm');
}

await browser.close();

console.log('\n✅ All captures complete! Files in:', outputDir);
console.log('\nScreenshot list:');
const files = await fs.readdir(outputDir);
const images = files.filter(f => f.endsWith('.png') || f.endsWith('.webm')).sort();
for (const file of images) {
  const stats = await fs.stat(path.join(outputDir, file));
  console.log(`  - ${file} (${(stats.size / 1024).toFixed(1)} KB)`);
}
