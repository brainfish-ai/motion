import { chromium } from "playwright";

async function captureAfterLoad(url: string, outputPath: string, waitSeconds: number) {
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
  });

  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  
  console.log(`→ ${url}`);
  await page.goto(url, { waitUntil: "networkidle", timeout: 90000 });
  
  // Wait for loading overlays to clear and scene to be ready
  console.log(`  Waiting for scene to load...`);
  await page.waitForTimeout(waitSeconds * 1000);
  
  // Check for canvas
  const canvas = await page.locator('canvas').first();
  const boundingBox = await canvas.boundingBox();
  
  if (boundingBox) {
    await page.screenshot({ 
      path: outputPath,
      clip: boundingBox
    });
    console.log(`  ✓ Saved canvas (${Math.round(boundingBox.width)}x${Math.round(boundingBox.height)}) to ${outputPath}`);
  } else {
    console.log(`  ✗ No canvas found`);
  }

  await browser.close();
}

const url = process.argv[2];
const output = process.argv[3];
const wait = parseFloat(process.argv[4] || "3");

captureAfterLoad(url, output, wait).catch(console.error);
