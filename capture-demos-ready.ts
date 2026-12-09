import { chromium } from "playwright";
import { exec } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);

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
  
  // Wait for status to show "live on WebGL2"
  console.log("Waiting for 'live on WebGL2' status...");
  try {
    await page.waitForFunction(
      () => {
        const statusEl = document.querySelector('[class*="status"]');
        return statusEl?.textContent?.includes('live on WebGL2');
      },
      { timeout: 180000 }
    );
    console.log("✓ Pip ready (live on WebGL2)");
  } catch (e) {
    console.log("Timeout waiting for Pip ready, checking status...");
    const status = await page.evaluate(() => {
      const el = document.querySelector('[class*="status"]');
      return el?.textContent || 'No status element';
    });
    console.log("Status text:", status);
  }
  
  // Wait for loading overlay to disappear
  await page.waitForSelector('text=Loading', { state: 'detached', timeout: 10000 }).catch(() => {});
  
  await page.waitForTimeout(2000);
  
  const pipCanvas = page.locator('canvas').first();
  const pipBox = await pipCanvas.boundingBox({ timeout: 30000 });
  if (pipBox) {
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-final-ready.png", clip: pipBox });
    console.log("✓ Pip poster captured");
    
    // Close-up of beanie
    const beanieBox = {
      x: pipBox.x + pipBox.width * 0.35,
      y: pipBox.y + pipBox.height * 0.08,
      width: pipBox.width * 0.3,
      height: pipBox.height * 0.25,
    };
    await page.screenshot({ path: "/opt/cursor/artifacts/pip-beanie-final.png", clip: beanieBox });
    console.log("✓ Beanie close-up captured");
  }
  
  // ========== STAR DEMO ==========
  console.log("\n=== STAR DEMO ===");
  console.log("Loading Star...");
  
  await page.goto("http://localhost:3001/demos/film-little-star?renderer=webgl2", { 
    waitUntil: "domcontentloaded",
    timeout: 60000 
  });
  
  const checkpoints = [60000, 120000, 180000];
  let ready = false;
  
  for (const timeout of checkpoints) {
    console.log(`Waiting for ready (${timeout/1000}s timeout)...`);
    
    try {
      await page.waitForFunction(
        () => {
          const statusEl = document.querySelector('[class*="status"]');
          const hasLoadingOverlay = !!document.querySelector('text=Loading');
          return statusEl?.textContent?.includes('live on WebGL2') && !hasLoadingOverlay;
        },
        { timeout: timeout }
      );
      
      ready = true;
      console.log("✓ Star ready (live on WebGL2, no loading overlay)");
      break;
    } catch (e) {
      console.log(`Not ready at ${timeout/1000}s, checking status...`);
      const status = await page.evaluate(() => {
        const el = document.querySelector('[class*="status"]');
        return el?.textContent || 'No status element';
      });
      console.log("Status text:", status);
      
      const consoleLogs = await page.evaluate(() => {
        return (window as any).__consoleLogs || [];
      });
      console.log("Console logs:", consoleLogs.slice(-10));
    }
  }
  
  if (!ready) {
    console.log("❌ Star never became ready");
    await page.screenshot({ path: "/opt/cursor/artifacts/star-not-ready.png" });
  } else {
    // Press Play button
    console.log("Pressing Play...");
    const playButton = page.locator('button:has-text("Play")');
    if (await playButton.count() > 0) {
      await playButton.click();
      console.log("✓ Play pressed");
    }
    
    await page.waitForTimeout(2000);
    
    const starCanvas = page.locator('canvas').first();
    const starBox = await starCanvas.boundingBox({ timeout: 30000 });
    if (starBox) {
      await page.screenshot({ path: "/opt/cursor/artifacts/star-final-ready.png", clip: starBox });
      console.log("✓ Star poster captured");
    }
  }

  await browser.close();
}

captureDemos().catch(console.error);
