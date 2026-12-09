import { chromium } from "playwright";

async function captureStar() {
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
  
  // Log all 404s
  const errors404: string[] = [];
  page.on('response', response => {
    if (response.status() === 404) {
      errors404.push(`404: ${response.url()}`);
      console.log(`❌ 404: ${response.url()}`);
    }
  });
  
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  
  console.log("Loading Star demo...");
  try {
    await page.goto("http://localhost:3001/demos/film-little-star?renderer=webgl2", { 
      waitUntil: "networkidle", 
      timeout: 120000 
    });
    
    console.log("\nWaiting for textures (network idle + 2s)...");
    await page.waitForTimeout(2000);
    
    console.log("\nChecking for canvas...");
    const canvasCount = await page.locator('canvas').count();
    console.log(`Canvas elements found: ${canvasCount}`);
    
    if (canvasCount > 0) {
      const canvas = page.locator('canvas').first();
      const box = await canvas.boundingBox({ timeout: 120000 });
      if (box) {
        await page.screenshot({ path: "/opt/cursor/artifacts/star-poster-final.png", clip: box });
        console.log("✓ Star poster captured");
      } else {
        console.log("✗ Canvas found but no bounding box");
      }
    } else {
      console.log("✗ No canvas found");
      await page.screenshot({ path: "/opt/cursor/artifacts/star-no-canvas-debug.png" });
    }
  } catch (error: any) {
    console.log("\n❌ ERROR:", error.message);
  }
  
  console.log("\n=== 404 Summary ===");
  if (errors404.length === 0) {
    console.log("✓ No 404 errors");
  } else {
    console.log(`Found ${errors404.length} 404 errors:`);
    errors404.forEach(err => console.log(err));
  }

  await browser.close();
}

captureStar().catch(console.error);
