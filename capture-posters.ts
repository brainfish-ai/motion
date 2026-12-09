import { chromium } from "playwright";

async function capturePosters() {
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
  
  // Pip poster
  console.log("Loading Pip demo...");
  await page.goto("http://localhost:3001/demos/pip?renderer=webgl2", { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(6000);
  
  const canvas1 = await page.locator('canvas').first();
  const box1 = await canvas1.boundingBox();
  if (box1) {
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-poster.png", clip: box1 });
    console.log("✓ Pip poster captured");
  }
  
  // Little Star poster
  console.log("Loading Little Star demo...");
  await page.goto("http://localhost:3001/demos/film-little-star?renderer=webgl2", { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(6000);
  
  const canvas2 = await page.locator('canvas').first();
  const box2 = await canvas2.boundingBox();
  if (box2) {
    await page.screenshot({ path: "/opt/cursor/artifacts/star-poster.png", clip: box2 });
    console.log("✓ Star poster captured");
  }
  
  // Beanie close-up for verification
  console.log("Capturing beanie close-up...");
  await page.goto("http://localhost:3001/demos/pip?renderer=webgl2", { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: "/opt/cursor/artifacts/pip-beanie-closeup.png", clip: { x: 400, y: 80, width: 400, height: 300 } });
  console.log("✓ Beanie close-up captured");

  await browser.close();
}

capturePosters().catch(console.error);
