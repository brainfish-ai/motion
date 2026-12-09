import { chromium } from "playwright";
import { cpSync } from "node:fs";

async function recordDemo(demoName: string, url: string, duration: number, outPath: string) {
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
  });

  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    recordVideo: {
      dir: "/tmp/videos",
      size: { width: 1600, height: 1000 },
    },
  });

  const page = await context.newPage();
  
  console.log(`→ Recording ${demoName} for ${duration}s`);
  await page.goto(url, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(duration * 1000);
  console.log(`  Recorded ${duration}s`);

  await page.close();
  await context.close();
  
  // Get video and copy it
  const videoPath = await page.video()!.path();
  cpSync(videoPath, outPath);
  console.log(`  ✓ Saved to ${outPath}`);

  await browser.close();
}

(async () => {
  const baseUrl = "http://localhost:3001";
  
  await recordDemo(
    "Pip says hi",
    `${baseUrl}/demos/pip?renderer=webgl2`,
    10,
    "/opt/cursor/artifacts/pip-demo.webm"
  );
  
  await recordDemo(
    "Pip and the Little Star",
    `${baseUrl}/demos/film-little-star?renderer=webgl2`,
    10,
    "/opt/cursor/artifacts/star-demo.webm"
  );
})().catch(console.error);
