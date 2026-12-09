import { chromium } from "playwright";

async function captureCloseup() {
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
  
  const url = "http://localhost:3001/demos/pip?renderer=webgl2";
  console.log(`→ ${url}`);
  await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  
  console.log(`  Waiting 2s...`);
  await page.waitForTimeout(2000);
  
  // Full frame
  await page.screenshot({ path: "/opt/cursor/artifacts/pip-eyes-check-full.png", fullPage: false });
  console.log(`  ✓ Full frame`);
  
  // Crop to Pip's face area (centered, upper portion)
  await page.screenshot({ 
    path: "/opt/cursor/artifacts/pip-eyes-check-face.png",
    clip: { x: 400, y: 80, width: 400, height: 300 }
  });
  console.log(`  ✓ Face close-up crop`);

  await browser.close();
}

captureCloseup().catch(console.error);
