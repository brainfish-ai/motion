import { chromium } from "playwright";

async function captureFresh() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--disable-gpu-shader-disk-cache",
    ],
  });

  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  
  console.log("Loading Pip demo with fresh cache...");
  await page.goto("http://localhost:3001/demos/pip?renderer=webgl2&_=" + Date.now(), { 
    waitUntil: "networkidle", 
    timeout: 60000 
  });
  
  console.log("Waiting for textures (network idle + 2s)...");
  await page.waitForTimeout(2000);
  
  console.log("Capturing...");
  const canvas = page.locator('canvas').first();
  const box = await canvas.boundingBox({ timeout: 30000 });
  
  if (box) {
    const timestamp = Date.now();
    await page.screenshot({ path: `/opt/cursor/artifacts/pip-fresh-${timestamp}.png`, clip: box });
    console.log(`✓ Saved pip-fresh-${timestamp}.png`);
  } else {
    console.log("✗ No canvas found");
  }

  await browser.close();
}

captureFresh().catch(console.error);
