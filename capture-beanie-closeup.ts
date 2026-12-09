import { chromium } from "playwright";

async function captureBeanie() {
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
  
  console.log("Loading Pip demo...");
  await page.goto("http://localhost:3001/demos/pip?renderer=webgl2", { 
    waitUntil: "networkidle", 
    timeout: 60000 
  });
  
  console.log("Waiting for textures (network idle + 2s)...");
  await page.waitForTimeout(2000);
  
  const canvas = await page.locator('canvas').first();
  const box = await canvas.boundingBox({ timeout: 30000 });
  
  if (box) {
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-full-hat.png", clip: box });
    console.log("✓ Full capture saved");
    
    // Close-up of beanie area (top center)
    const beanieBox = {
      x: box.x + box.width * 0.35,
      y: box.y + box.height * 0.08,
      width: box.width * 0.3,
      height: box.height * 0.25,
    };
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-beanie-closeup.png", clip: beanieBox });
    console.log("✓ Beanie close-up saved");
  } else {
    console.log("✗ Canvas not found");
  }

  await browser.close();
}

captureBeanie().catch(console.error);
