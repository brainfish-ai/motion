import { chromium } from "playwright";

async function capture() {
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
  
  console.log("→ Little Star t=2s");
  await page.goto("http://localhost:3001/demos/film-little-star?renderer=webgl2", { 
    waitUntil: "networkidle", 
    timeout: 60000 
  });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: "/opt/cursor/artifacts/star-t2-verify.png" });
  console.log("  ✓ t=2s");
  
  console.log("→ Little Star t=6s");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: "/opt/cursor/artifacts/star-t6-verify.png" });
  console.log("  ✓ t=6s");

  await browser.close();
}

capture().catch(console.error);
