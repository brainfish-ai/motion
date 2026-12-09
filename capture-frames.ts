import { chromium } from 'playwright';
import { writeFileSync } from 'fs';

const CHROME_FLAGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--disable-gpu-sandbox',
  '--disable-dev-shm-usage',
];

interface CaptureResult {
  success: boolean;
  path?: string;
  error?: string;
  logs: string[];
}

async function captureCanvas(
  url: string,
  outputPath: string,
  waitMs: number = 8000
): Promise<CaptureResult> {
  const logs: string[] = [];
  
  try {
    const browser = await chromium.launch({
      headless: true,
      args: CHROME_FLAGS,
    });
    
    const page = await browser.newPage({ 
      viewport: { width: 1920, height: 1080 }
    });
    
    page.on('console', msg => logs.push(`${msg.type()}: ${msg.text()}`));
    page.on('pageerror', err => logs.push(`ERROR: ${err.toString()}`));
    
    console.log(`Navigating to ${url}`);
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    
    console.log(`Waiting ${waitMs}ms for scene to render...`);
    await page.waitForTimeout(waitMs);
    
    // Screenshot ONLY the canvas element
    const canvas = page.locator('canvas');
    await canvas.screenshot({ path: outputPath, type: 'png' });
    
    await browser.close();
    
    console.log(`✓ Captured to ${outputPath}`);
    return { success: true, path: outputPath, logs };
  } catch (error) {
    return { 
      success: false, 
      error: error instanceof Error ? error.message : String(error),
      logs 
    };
  }
}

async function main() {
  const artifactsDir = '/opt/cursor/artifacts';
  
  console.log('\n=== BEFORE: Production Site ===\n');
  
  const pipBefore = await captureCanvas(
    'https://motionsdk.dev/demos/pip-says-hi?renderer=webgl2',
    `${artifactsDir}/pip-before.png`,
    8000
  );
  
  const starBefore = await captureCanvas(
    'https://motionsdk.dev/demos/pip-and-the-little-star?renderer=webgl2',
    `${artifactsDir}/little-star-before.png`,
    8000
  );
  
  console.log('\n=== Summary ===');
  console.log(`Pip before: ${pipBefore.success ? '✅' : '❌'}`);
  console.log(`Little Star before: ${starBefore.success ? '✅' : '❌'}`);
  
  if (!pipBefore.success || !starBefore.success) {
    console.error('\nErrors:', { pipBefore, starBefore });
    process.exit(1);
  }
  
  writeFileSync(`${artifactsDir}/before-logs.json`, JSON.stringify({ pipBefore, starBefore }, null, 2));
}

main();
