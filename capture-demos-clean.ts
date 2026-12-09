import { chromium } from "playwright";

async function captureDemos() {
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
  
  // ========== PIP DEMO ==========
  console.log("=== PIP DEMO ===");
  console.log("Loading Pip...");
  
  await page.goto("http://localhost:3001/demos/pip?renderer=webgl2", { 
    waitUntil: "domcontentloaded",
    timeout: 60000 
  });
  
  // Wait for canvas to appear
  console.log("Waiting for canvas...");
  await page.waitForSelector('canvas', { timeout: 30000 });
  
  // Wait for "Loading" text to disappear
  console.log("Waiting for loading to finish...");
  await page.waitForFunction(
    () => !document.body.textContent?.includes('Loading'),
    { timeout: 60000 }
  ).catch(() => console.log("Timeout waiting for loading to finish"));
  
  // Additional 2s for textures
  await page.waitForTimeout(2000);
  
  const pipCanvas = page.locator('canvas').first();
  const pipBox = await pipCanvas.boundingBox({ timeout: 30000 });
  if (pipBox) {
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-clean.png", clip: pipBox });
    console.log("✓ Pip poster captured");
    
    // Close-up of beanie
    const beanieBox = {
      x: pipBox.x + pipBox.width * 0.35,
      y: pipBox.y + pipBox.height * 0.08,
      width: pipBox.width * 0.3,
      height: pipBox.height * 0.25,
    };
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-beanie-closeup.png", clip: beanieBox });
    console.log("✓ Beanie close-up captured");
  }
  
  // ========== STAR DEMO ==========
  console.log("\n=== STAR DEMO ===");
  console.log("Loading Star...");
  
  await page.goto("http://localhost:3001/demos/film-little-star?renderer=webgl2", { 
    waitUntil: "domcontentloaded",
    timeout: 60000 
  });
  
  console.log("Waiting for canvas...");
  await page.waitForSelector('canvas', { timeout: 180000 });
  
  console.log("Waiting for 'Loading' to disappear...");
  const startTime = Date.now();
  let lastStatus = "";
  
  while (true) {
    const elapsed = Date.now() - startTime;
    
    // Check if loading finished
    const hasLoading = await page.evaluate(() => {
      return document.body.textContent?.includes('Loading');
    });
    
    if (!hasLoading) {
      console.log("✓ Loading finished");
      break;
    }
    
    // Print status at checkpoints
    if (elapsed >= 60000 && elapsed < 61000) {
      const status = await page.evaluate(() => document.body.textContent?.substring(0, 500) || '');
      console.log("Status at 60s:", status);
    } else if (elapsed >= 120000 && elapsed < 121000) {
      const status = await page.evaluate(() => document.body.textContent?.substring(0, 500) || '');
      console.log("Status at 120s:", status);
    }
    
    if (elapsed > 180000) {
      console.log("❌ Timeout at 180s");
      const finalStatus = await page.evaluate(() => document.body.textContent?.substring(0, 500) || '');
      console.log("Final status:", finalStatus);
      
      await page.screenshot({ path: "/opt/cursor/artifacts/star-timeout.png" });
      break;
    }
    
    await page.waitForTimeout(500);
  }
  
  // Press Play if button exists
  const playButton = page.locator('button:has-text("Play")');
  if (await playButton.count() > 0) {
    console.log("Pressing Play...");
    await playButton.click();
  }
  
  await page.waitForTimeout(2000);
  
  const starCanvas = page.locator('canvas').first();
  const starBox = await starCanvas.boundingBox({ timeout: 30000 });
  if (starBox) {
    await page.screenshot({ path: "/opt/cursor/artifacts/star-clean.png", clip: starBox });
    console.log("✓ Star poster captured");
  }

  await browser.close();
}

captureDemos().catch(console.error);
