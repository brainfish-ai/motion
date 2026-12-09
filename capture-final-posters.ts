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
  
  // Listen for console messages to debug
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  
  // Pip poster with darker teal beanie
  console.log("Loading Pip demo...");
  await page.goto("http://localhost:3001/demos/pip?renderer=webgl2", { 
    waitUntil: "networkidle", 
    timeout: 120000 
  });
  
  console.log("Waiting for textures to load...");
  await page.waitForTimeout(8000);
  
  const canvas1 = await page.locator('canvas').first();
  const box1 = await canvas1.boundingBox({ timeout: 30000 });
  if (box1) {
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-darker-teal.png", clip: box1 });
    console.log("✓ Pip poster captured");
  } else {
    console.log("✗ Pip canvas not found");
  }
  
  // Star poster with extended timeout
  console.log("\nLoading Star demo...");
  try {
    await page.goto("http://localhost:3001/demos/film-little-star?renderer=webgl2", { 
      waitUntil: "networkidle", 
      timeout: 120000 
    });
    
    console.log("Waiting for Star scene to load...");
    await page.waitForTimeout(10000);
    
    // Check if canvas exists
    const canvasCount = await page.locator('canvas').count();
    console.log(`Canvas elements found: ${canvasCount}`);
    
    if (canvasCount > 0) {
      const canvas2 = await page.locator('canvas').first();
      const box2 = await canvas2.boundingBox({ timeout: 120000 });
      if (box2) {
        await page.screenshot({ path: "/opt/cursor/artifacts/star-final.png", clip: box2 });
        console.log("✓ Star poster captured");
      } else {
        console.log("✗ Star canvas found but no bounding box");
        await page.screenshot({ path: "/opt/cursor/artifacts/star-fullpage-debug.png" });
        console.log("Saved full page screenshot for debugging");
      }
    } else {
      console.log("✗ No canvas found on Star demo");
      await page.screenshot({ path: "/opt/cursor/artifacts/star-no-canvas.png" });
      console.log("Saved screenshot - no canvas detected");
    }
  } catch (error: any) {
    console.log("ERROR capturing Star:");
    console.log(error.message);
    await page.screenshot({ path: "/opt/cursor/artifacts/star-error.png" });
  }

  await browser.close();
}

capturePosters().catch(console.error);
