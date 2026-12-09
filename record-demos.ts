import { chromium } from "playwright";

async function recordDemo(demoName: string, url: string, duration: number) {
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
  console.log(`  ✓ Recorded ${duration}s`);

  await context.close();
  await browser.close();
  
  // Get the video path
  const videoPath = await page.video()?.path();
  return videoPath;
}

(async () => {
  const baseUrl = "http://localhost:3001";
  
  const pipVideo = await recordDemo(
    "Pip says hi",
    `${baseUrl}/demos/pip?renderer=webgl2`,
    10
  );
  console.log(`Pip video: ${pipVideo}`);
  
  const starVideo = await recordDemo(
    "Pip and the Little Star",
    `${baseUrl}/demos/film-little-star?renderer=webgl2`,
    10
  );
  console.log(`Star video: ${starVideo}`);
})().catch(console.error);
