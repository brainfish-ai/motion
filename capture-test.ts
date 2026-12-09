import { chromium } from "playwright";

async function captureDemo(url: string, outputPath: string) {
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
  });

  const page = await browser.newPage();
  console.log(`→ ${url}`);
  
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: outputPath, fullPage: false });
  console.log(`  ✓ ${outputPath}`);

  await browser.close();
}

const url = process.argv[2] || "http://localhost:3002/demos/texture-test.html?renderer=webgl2";
const output = process.argv[3] || "/opt/cursor/artifacts/texture-test.png";

captureDemo(url, output).catch(console.error);
