import { chromium } from 'playwright';
import { readFileSync, statSync } from 'fs';

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle']
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

console.log('Loading VR panoramas from docs site...');
await page.goto('http://localhost:5400/demos/vr-panoramas');
await page.waitForSelector('canvas', { state: 'visible', timeout: 15000 });
await page.waitForTimeout(8000); // Let scene fully load with GLBs

// Helper to calculate byte-level differences
function compareFiles(path1, path2) {
  try {
    const buf1 = readFileSync(path1);
    const buf2 = readFileSync(path2);
    let diff = 0;
    const minLen = Math.min(buf1.length, buf2.length);
    for (let i = 0; i < minLen; i += 100) { // Sample every 100th byte for speed
      if (buf1[i] !== buf2[i]) diff++;
    }
    const sampledPercent = (diff / (minLen/100) * 100).toFixed(2);
    return { diffBytes: diff, percentDiff: sampledPercent, size1: buf1.length, size2: buf2.length };
  } catch (err) {
    return { error: err.message };
  }
}

console.log('\n=== Capturing Scene 1 (Kings Chamber) ===');
await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene1-center.png' });
const size1 = statSync('/opt/cursor/artifacts/VERIFIED-scene1-center.png').size;
console.log(`Size: ${(size1/1024).toFixed(1)} KB`);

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
const leftVsCenter = compareFiles('/opt/cursor/artifacts/VERIFIED-scene1-left.png', '/opt/cursor/artifacts/VERIFIED-scene1-center.png');
const rightVsCenter = compareFiles('/opt/cursor/artifacts/VERIFIED-scene1-right.png', '/opt/cursor/artifacts/VERIFIED-scene1-center.png');
console.log('Left vs Center diff:', leftVsCenter.percentDiff + '%', `(${leftVsCenter.diffBytes} sampled bytes)`);
console.log('Right vs Center diff:', rightVsCenter.percentDiff + '%', `(${rightVsCenter.diffBytes} sampled bytes)`);

// Reset and capture other scenes
await page.keyboard.press('r');
await page.waitForTimeout(1000);

console.log('\n=== Capturing Scene 2 (Giza Night) ===');
// Try to find Next button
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
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene2-giza.png' });
  const size2 = statSync('/opt/cursor/artifacts/VERIFIED-scene2-giza.png').size;
  console.log(`Size: ${(size2/1024).toFixed(1)} KB`);
  
  console.log('\n=== Capturing Scene 3 (Rainforest) ===');
  await nextBtn.click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene3-rainforest.png' });
  
  console.log('\n=== Capturing Scene 4 (Orbital) ===');
  await nextBtn.click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/opt/cursor/artifacts/VERIFIED-scene4-orbital.png' });
} else {
  console.log('⚠ Next button not found - only captured Scene 1');
}

// Compare all 4 scenes
console.log('\n=== Scene Variety Verification ===');
const s1vs2 = compareFiles('/opt/cursor/artifacts/VERIFIED-scene1-center.png', '/opt/cursor/artifacts/VERIFIED-scene2-giza.png');
const s2vs3 = compareFiles('/opt/cursor/artifacts/VERIFIED-scene2-giza.png', '/opt/cursor/artifacts/VERIFIED-scene3-rainforest.png');
const s3vs4 = compareFiles('/opt/cursor/artifacts/VERIFIED-scene3-rainforest.png', '/opt/cursor/artifacts/VERIFIED-scene4-orbital.png');
console.log('Scene1 vs Scene2 diff:', s1vs2.percentDiff + '%');
console.log('Scene2 vs Scene3 diff:', s2vs3.percentDiff + '%');
console.log('Scene3 vs Scene4 diff:', s3vs4.percentDiff + '%');

// Summary
console.log('\n=== VERIFICATION SUMMARY ===');
console.log('✓ Parallax working:', parseFloat(leftVsCenter.percentDiff) > 1.0 ? 'YES' : 'NO');
console.log('✓ Scenes different:', parseFloat(s1vs2.percentDiff) > 5.0 ? 'YES' : 'NO');
console.log('\nIf all scenes are <5% different, panoramas are NOT loading correctly!');

await browser.close();
console.log('\n✓ Capture complete');
