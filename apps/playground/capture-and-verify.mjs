import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';
import { createCanvas, loadImage } from 'canvas';

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle']
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

console.log('Loading VR panoramas from docs site...');
await page.goto('http://localhost:5400/demos/vr-panoramas');
await page.waitForSelector('canvas', { state: 'visible', timeout: 15000 });
await page.waitForTimeout(8000); // Let scene fully load with GLBs

// Helper to calculate image differences
function compareImages(path1, path2) {
  try {
    const buf1 = readFileSync(path1);
    const buf2 = readFileSync(path2);
    let diff = 0;
    const minLen = Math.min(buf1.length, buf2.length);
    for (let i = 0; i < minLen; i++) {
      if (buf1[i] !== buf2[i]) diff++;
    }
    return { diffPixels: diff, percentDiff: (diff / minLen * 100).toFixed(2) };
  } catch (err) {
    return { error: err.message };
  }
}

// Helper to check if image is mostly flat color
function checkFlatColor(path) {
  try {
    const buf = readFileSync(path);
    const samples = 1000;
    let sameCount = 0;
    const first = buf.slice(0, 3);
    for (let i = 0; i < samples; i++) {
      const offset = Math.floor(Math.random() * (buf.length - 3));
      const r = buf[offset], g = buf[offset+1], b = buf[offset+2];
      if (Math.abs(r - first[0]) < 10 && Math.abs(g - first[1]) < 10 && Math.abs(b - first[2]) < 10) {
        sameCount++;
      }
    }
    const flatPercent = (sameCount / samples * 100).toFixed(1);
    return { flatPercent, isFlat: parseFloat(flatPercent) > 90 };
  } catch (err) {
    return { error: err.message };
  }
}

console.log('\n=== Capturing Scene 1 (Kings Chamber) ===');
await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene1-center.png' });
console.log('Checking if flat color:', checkFlatColor('/opt/cursor/artifacts/VERIFIED-scene1-center.png'));

// Move head left for parallax
console.log('\n=== Capturing Parallax Left ===');
for (let i = 0; i < 5; i++) {
  await page.keyboard.press('a');
  await page.waitForTimeout(100);
}
await page.waitForTimeout(500);
await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene1-left.png' });

// Move head right
console.log('\n=== Capturing Parallax Right ===');
for (let i = 0; i < 10; i++) {
  await page.keyboard.press('d');
  await page.waitForTimeout(100);
}
await page.waitForTimeout(500);
await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene1-right.png' });

// Compare parallax images
console.log('\n=== Parallax Verification ===');
const leftVsCenter = compareImages('/opt/cursor/artifacts/VERIFIED-scene1-left.png', '/opt/cursor/artifacts/VERIFIED-scene1-center.png');
const rightVsCenter = compareImages('/opt/cursor/artifacts/VERIFIED-scene1-right.png', '/opt/cursor/artifacts/VERIFIED-scene1-center.png');
console.log('Left vs Center diff:', leftVsCenter);
console.log('Right vs Center diff:', rightVsCenter);

// Reset and capture other scenes
await page.keyboard.press('r');
await page.waitForTimeout(500);

console.log('\n=== Capturing Scene 2 (Giza Night) ===');
const nextBtn = await page.waitForSelector('button[aria-label="Next demo"]', { timeout: 5000 }).catch(() => null);
if (nextBtn) {
  await nextBtn.click();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene2-giza.png' });
  console.log('Checking if flat color:', checkFlatColor('/opt/cursor/artifacts/VERIFIED-scene2-giza.png'));
  
  console.log('\n=== Capturing Scene 3 (Rainforest) ===');
  await nextBtn.click();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene3-rainforest.png' });
  
  console.log('\n=== Capturing Scene 4 (Orbital) ===');
  await nextBtn.click();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene4-orbital.png' });
}

// Compare all 4 scenes
console.log('\n=== Scene Variety Verification ===');
const s1vs2 = compareImages('/opt/cursor/artifacts/VERIFIED-scene1-center.png', '/opt/cursor/artifacts/VERIFIED-scene2-giza.png');
const s2vs3 = compareImages('/opt/cursor/artifacts/VERIFIED-scene2-giza.png', '/opt/cursor/artifacts/VERIFIED-scene3-rainforest.png');
const s3vs4 = compareImages('/opt/cursor/artifacts/VERIFIED-scene3-rainforest.png', '/opt/cursor/artifacts/VERIFIED-scene4-orbital.png');
console.log('Scene1 vs Scene2 diff:', s1vs2);
console.log('Scene2 vs Scene3 diff:', s2vs3);
console.log('Scene3 vs Scene4 diff:', s3vs4);

// Summary
console.log('\n=== VERIFICATION SUMMARY ===');
const flat1 = checkFlatColor('/opt/cursor/artifacts/VERIFIED-scene1-center.png');
const flat2 = checkFlatColor('/opt/cursor/artifacts/VERIFIED-scene2-giza.png');
console.log('Scene 1 flat?', flat1.isFlat, `(${flat1.flatPercent}%)`);
console.log('Scene 2 flat?', flat2.isFlat, `(${flat2.flatPercent}%)`);
console.log('Parallax working?', parseFloat(leftVsCenter.percentDiff) > 0.1);
console.log('Scenes different?', parseFloat(s1vs2.percentDiff) > 5);

await browser.close();
console.log('\n✓ Verification complete');
