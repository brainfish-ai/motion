import { chromium } from 'playwright';
import { readFileSync } from 'fs';

const browser = await chromium.launch({
  headless: true,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist'
  ]
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

// Helper to calculate mean RGB values from PNG buffer
function calculateMeanPixels(pngPath) {
  const buf = readFileSync(pngPath);
  let r = 0, g = 0, b = 0, count = 0;
  
  // Sample every 1000th pixel for speed
  for (let i = 0; i < buf.length - 3; i += 3000) {
    r += buf[i];
    g += buf[i + 1];
    b += buf[i + 2];
    count++;
  }
  
  return {
    r: (r / count).toFixed(2),
    g: (g / count).toFixed(2),
    b: (b / count).toFixed(2),
    count
  };
}

// Helper to calculate pairwise difference
function calculateDiff(path1, path2) {
  const buf1 = readFileSync(path1);
  const buf2 = readFileSync(path2);
  let diff = 0;
  const minLen = Math.min(buf1.length, buf2.length);
  
  for (let i = 0; i < minLen; i += 100) {
    if (buf1[i] !== buf2[i]) diff++;
  }
  
  return {
    diffCount: diff,
    percentDiff: ((diff / (minLen / 100)) * 100).toFixed(2)
  };
}

console.log('Loading VR panoramas from static build with WebGL2...');
await page.goto('http://localhost:5401/demos/vr-panoramas?renderer=webgl2');
await page.waitForSelector('canvas', { state: 'attached', timeout: 20000 });
await page.waitForTimeout(10000); // Let GLBs fully load

console.log('\n=== Scene 1 (Kings Chamber) ===');
await page.screenshot({ path: '/opt/cursor/artifacts/STATIC-scene1.png' });
const mean1 = calculateMeanPixels('/opt/cursor/artifacts/STATIC-scene1.png');
console.log('Mean RGB:', mean1);

// Capture parallax - center position
console.log('\n=== Parallax Center ===');
await page.keyboard.press('r'); // Reset
await page.waitForTimeout(500);
await page.screenshot({ path: '/opt/cursor/artifacts/STATIC-parallax-center.png' });

// Capture parallax - left position  
console.log('\n=== Parallax Left ===');
for (let i = 0; i < 7; i++) {
  await page.keyboard.press('a');
  await page.waitForTimeout(100);
}
await page.waitForTimeout(500);
await page.screenshot({ path: '/opt/cursor/artifacts/STATIC-parallax-left.png' });

console.log('\n=== Scene 2 (Giza Night) ===');
await page.keyboard.press('r');
await page.waitForTimeout(500);

// Find Next button
const buttons = await page.$$('button');
let nextBtn = null;
for (const btn of buttons) {
  const text = await btn.textContent();
  if (text && text.toLowerCase().includes('next')) {
    nextBtn = btn;
    break;
  }
}

if (nextBtn) {
  await nextBtn.click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: '/opt/cursor/artifacts/STATIC-scene2.png' });
  const mean2 = calculateMeanPixels('/opt/cursor/artifacts/STATIC-scene2.png');
  console.log('Mean RGB:', mean2);
  
  console.log('\n=== Scene 3 (Rainforest) ===');
  await nextBtn.click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: '/opt/cursor/artifacts/STATIC-scene3.png' });
  const mean3 = calculateMeanPixels('/opt/cursor/artifacts/STATIC-scene3.png');
  console.log('Mean RGB:', mean3);
  
  console.log('\n=== Scene 4 (Orbital) ===');
  await nextBtn.click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: '/opt/cursor/artifacts/STATIC-scene4.png' });
  const mean4 = calculateMeanPixels('/opt/cursor/artifacts/STATIC-scene4.png');
  console.log('Mean RGB:', mean4);
  
  // Calculate pairwise diffs
  console.log('\n=== Pairwise Scene Differences ===');
  const diff12 = calculateDiff('/opt/cursor/artifacts/STATIC-scene1.png', '/opt/cursor/artifacts/STATIC-scene2.png');
  const diff23 = calculateDiff('/opt/cursor/artifacts/STATIC-scene2.png', '/opt/cursor/artifacts/STATIC-scene3.png');
  const diff34 = calculateDiff('/opt/cursor/artifacts/STATIC-scene3.png', '/opt/cursor/artifacts/STATIC-scene4.png');
  console.log('Scene1 vs Scene2:', diff12.percentDiff + '%');
  console.log('Scene2 vs Scene3:', diff23.percentDiff + '%');
  console.log('Scene3 vs Scene4:', diff34.percentDiff + '%');
  
  console.log('\n=== Parallax Difference ===');
  const diffParallax = calculateDiff('/opt/cursor/artifacts/STATIC-parallax-center.png', '/opt/cursor/artifacts/STATIC-parallax-left.png');
  console.log('Center vs Left:', diffParallax.percentDiff + '%');
}

await browser.close();
console.log('\n✓ Static build captures complete');
