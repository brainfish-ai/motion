import { chromium } from "playwright";

async function captureDemo() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--disable-gpu-driver-bug-workarounds",
    ],
  });

  const page = await browser.newPage();
  
  // Collect console messages
  const consoleMessages: string[] = [];
  page.on("console", (msg) => {
    consoleMessages.push(`[${msg.type()}] ${msg.text()}`);
  });

  // Collect errors
  page.on("pageerror", (err) => {
    consoleMessages.push(`[ERROR] ${err.toString()}`);
  });

  const url = "http://localhost:3001/demos/pip.html?renderer=webgl2";
  console.log(`→ ${url}`);
  
  await page.goto(url, { waitUntil: "networkidle" });
  console.log(`  Waiting 10s...`);
  await page.waitForTimeout(10000);

  await page.screenshot({ path: "/opt/cursor/artifacts/pip-console-test.png", fullPage: false });
  console.log(`  ✓ /opt/cursor/artifacts/pip-console-test.png`);

  console.log("\n=== Console Messages ===");
  consoleMessages.forEach((msg) => console.log(msg));

  await browser.close();
}

captureDemo().catch(console.error);
