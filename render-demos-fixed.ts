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
    
    // Navigate
    console.log(`Navigating to ${url}`);
    await page.goto(url, { waitUntil: 'networkidle' });
    
    // Hide the UI sidebar to get clean canvas shot
    await page.evaluate(() => {
      const aside = document.querySelector('aside');
      if (aside) (aside as HTMLElement).style.display = 'none';
      
      const viewportActions = document.querySelector('.viewport-actions');
      if (viewportActions) (viewportActions as HTMLElement).style.display = 'none';
    });
    
    // Wait for scene to load and render
    console.log(`Waiting ${waitForTime}ms for render...`);
    await page.waitForTimeout(waitForTime);
    
    // Capture just the canvas
    const canvas = await page.$('canvas#view');
    if (canvas) {
      console.log(`Capturing canvas screenshot to ${outputPath}`);
      await canvas.screenshot({ path: outputPath, type: 'png' });
    } else {
      throw new Error('Canvas element not found');
    }
    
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
  
  console.log('=== Rendering Pip says hi (FIXED) ===');
  const pipResult = await captureDemoFrame(
    `${baseUrl}/?scene=/demos/pip-upgraded.json&renderer=webgl2`,
    `${artifactsDir}/pip-upgraded-frame-v2.png`,
    8000
  );
  
  console.log('Pip result:', pipResult.success ? 'SUCCESS' : 'FAILED');
  if (!pipResult.success) {
    console.error('Error:', pipResult.error);
  }
  console.log('Console logs:', pipResult.logs.slice(-5)); // Last 5
  
  writeFileSync(`${artifactsDir}/pip-render-log-v2.json`, JSON.stringify(pipResult, null, 2));
  
  console.log('\n=== Rendering Little Star (FIXED) ===');
  const starResult = await captureDemoFrame(
    `${baseUrl}/?scene=/demos/film-little-star-upgraded.json&t=2&renderer=webgl2`,
    `${artifactsDir}/little-star-upgraded-frame-v2.png`,
    12000
  );
  
  console.log('Little Star result:', starResult.success ? 'SUCCESS' : 'FAILED');
  if (!starResult.success) {
    console.error('Error:', starResult.error);
  }
  console.log('Console logs:', starResult.logs.slice(-5));
  
  writeFileSync(`${artifactsDir}/little-star-render-log-v2.json`, JSON.stringify(starResult, null, 2));
  
  console.log('\n=== Summary ===');
  console.log(`Pip: ${pipResult.success ? '✅' : '❌'}`);
  console.log(`Little Star: ${starResult.success ? '✅' : '❌'}`);
  console.log(`\nFrames saved to ${artifactsDir}/`);
  
  process.exit(pipResult.success && starResult.success ? 0 : 1);
}

main();
