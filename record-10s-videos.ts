import { chromium } from "playwright";
import { cpSync } from "node:fs";

async function record10sVideo(demoName: string, url: string, outPath: string) {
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
      dir: "/tmp/motion-videos",
      size: { width: 1600, height: 1000 },
    },
  });

  const page = await context.newPage();
  
  console.log(`→ Recording ${demoName}`);
  await page.goto(url, { waitUntil: "networkidle", timeout: 90000 });
  
  // Wait for scene to load (past loading overlays)
  console.log(`  Waiting for scene to load...`);
  await page.waitForTimeout(4000);
  
  // Record 10 seconds of motion
  console.log(`  Recording 10s...`);
  await page.waitForTimeout(10000);
  
  await page.close();
  await context.close();
  
  // Copy video
  const videoPath = await page.video()!.path();
  cpSync(videoPath, outPath);
  console.log(`  ✓ Saved to ${outPath}`);

  await browser.close();
}

(async () => {
  const baseUrl = "http://localhost:3001";
  
  await record10sVideo(
    "Pip says hi",
    `${baseUrl}/demos/pip?renderer=webgl2`,
    "/tmp/pip-recording.webm"
  );
  
  await record10sVideo(
    "Pip and the Little Star",
    `${baseUrl}/demos/film-little-star?renderer=webgl2`,
    "/tmp/star-recording.webm"
  );
})().catch(console.error);
