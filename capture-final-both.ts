import { chromium } from "playwright";

async function capture() {
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });

  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  
  // ========== PIP ==========
  console.log("=== PIP ===");
  await page.goto("http://localhost:3001/demos/pip?renderer=webgl2", { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForSelector('canvas', { timeout: 60000 });
  await page.waitForFunction(() => !document.body.textContent?.includes('Loading'), { timeout: 60000 });
  await page.waitForTimeout(2000);
  
  const pipCanvas = page.locator('canvas').first();
  const pipBox = await pipCanvas.boundingBox({ timeout: 30000 });
  if (pipBox) {
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-final.png", clip: pipBox });
    console.log("✓ Pip captured");
    
    // Beanie closeup
    const beanie = { x: pipBox.x + pipBox.width * 0.35, y: pipBox.y + pipBox.height * 0.08, width: pipBox.width * 0.3, height: pipBox.height * 0.25 };
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-beanie-final.png", clip: beanie });
    console.log("✓ Beanie captured");
  }
  
  // ========== STAR ==========
  console.log("\n=== STAR ===");
  await page.goto("http://localhost:3001/demos/film-little-star?renderer=webgl2", { waitUntil: "domcontentloaded", timeout: 60000 });
  
  console.log("Waiting for canvas and loading to finish...");
  await page.waitForSelector('canvas', { timeout: 180000 });
  
  let ready = false;
  for (let i = 0; i < 360; i++) {
    const hasLoading = await page.evaluate(() => document.body.textContent?.includes('Loading'));
    if (!hasLoading) {
      ready = true;
      break;
    }
    await page.waitForTimeout(500);
  }
  
  if (!ready) {
    console.log("❌ Star still loading after 180s");
  } else {
    console.log("✓ Star ready");
    
    // Press Play
    const playBtn = page.locator('button:has-text("Play")');
    if (await playBtn.count() > 0) {
      await playBtn.click();
      console.log("Play pressed");
    }
    
    await page.waitForTimeout(2000);
    
    const starCanvas = page.locator('canvas').first();
    const starBox = await starCanvas.boundingBox({ timeout: 30000 });
    if (starBox) {
      await page.screenshot({ path: "/opt/cursor/artifacts/star-final.png", clip: starBox });
      console.log("✓ Star captured");
    }
  }

  await browser.close();
}

capture().catch(console.error);
