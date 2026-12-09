import { chromium } from "playwright";

async function captureFrame(url: string, outputPath: string, timeSeconds: number) {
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
  
  console.log(`→ ${url}`);
  await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  
  console.log(`  Waiting ${timeSeconds}s...`);
  await page.waitForTimeout(timeSeconds * 1000);
  
  await page.screenshot({ path: outputPath, fullPage: false });
  console.log(`  ✓ ${outputPath}`);

  await browser.close();
}

const url = process.argv[2];
const output = process.argv[3];
const time = parseFloat(process.argv[4] || "2");

captureFrame(url, output, time).catch(console.error);
