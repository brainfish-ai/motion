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

async function captureDemoFrame(
  url: string,
  outputPath: string,
  waitForTime: number = 5000
): Promise<{ success: boolean; error?: string; logs: string[] }> {
  const logs: string[] = [];
  
  try {
    const browser = await chromium.launch({
      headless: true,
      args: CHROME_FLAGS,
    });
    
    const page = await browser.newPage({ 
      viewport: { width: 1920, height: 1080 }
    });
    
    // Capture console messages
    page.on('console', msg => logs.push(`CONSOLE: ${msg.text()}`));
    page.on('pageerror', err => logs.push(`PAGE ERROR: ${err.toString()}`));
    
    // Navigate with WebGL2 renderer
    console.log(`Navigating to ${url}?renderer=webgl2`);
    await page.goto(`${url}?renderer=webgl2`, { waitUntil: 'networkidle' });
    
    // Wait for scene to load and render
    console.log(`Waiting ${waitForTime}ms for render...`);
    await page.waitForTimeout(waitForTime);
    
    // Capture screenshot
    console.log(`Capturing screenshot to ${outputPath}`);
    await page.screenshot({ path: outputPath, type: 'png' });
    
    await browser.close();
    
    return { success: true, logs };
  } catch (error) {
    return { 
      success: false, 
      error: error instanceof Error ? error.message : String(error),
      logs 
    };
  }
}

async function main() {
  const baseUrl = 'http://localhost:3000';
  const artifactsDir = '/opt/cursor/artifacts';
  
  console.log('=== Rendering Pip says hi ===');
  const pipResult = await captureDemoFrame(
    `${baseUrl}/?scene=/demos/pip-upgraded.json`,
    `${artifactsDir}/pip-upgraded-frame.png`,
    8000 // Extra time for textures to load
  );
  
  console.log('Pip result:', pipResult.success ? 'SUCCESS' : 'FAILED');
  if (!pipResult.success) {
    console.error('Error:', pipResult.error);
  }
  console.log('Console logs:', pipResult.logs.slice(0, 10));
  
  writeFileSync(`${artifactsDir}/pip-render-log.json`, JSON.stringify(pipResult, null, 2));
  
  console.log('\n=== Rendering Little Star ===');
  const starResult = await captureDemoFrame(
    `${baseUrl}/?scene=/demos/film-little-star-upgraded.json&t=2`,
    `${artifactsDir}/little-star-upgraded-frame.png`,
    12000 // Complex scene needs more time
  );
  
  console.log('Little Star result:', starResult.success ? 'SUCCESS' : 'FAILED');
  if (!starResult.success) {
    console.error('Error:', starResult.error);
  }
  console.log('Console logs:', starResult.logs.slice(0, 10));
  
  writeFileSync(`${artifactsDir}/little-star-render-log.json`, JSON.stringify(starResult, null, 2));
  
  console.log('\n=== Summary ===');
  console.log(`Pip: ${pipResult.success ? '✅' : '❌'}`);
  console.log(`Little Star: ${starResult.success ? '✅' : '❌'}`);
  console.log(`\nFrames saved to ${artifactsDir}/`);
  
  process.exit(pipResult.success && starResult.success ? 0 : 1);
}

main();
