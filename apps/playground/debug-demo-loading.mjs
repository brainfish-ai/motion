import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-gl=angle']
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

// Listen for console messages
page.on('console', msg => {
  const type = msg.type();
  if (type === 'error' || type === 'warning') {
    console.log(`[${type.toUpperCase()}]`, msg.text());
  }
});

// Listen for failed requests
page.on('requestfailed', request => {
  console.log(`[REQUEST FAILED] ${request.url()}`);
  console.log(`  Failure: ${request.failure().errorText}`);
});

// Listen for responses
const failedResources = [];
page.on('response', response => {
  const url = response.url();
  const status = response.status();
  if (status >= 400) {
    console.log(`[${status}] ${url}`);
    failedResources.push({ url, status });
  } else if (url.includes('panorama')) {
    console.log(`[${status}] ${url.split('/').pop()}`);
  }
});

console.log('Loading /demos/vr-panoramas...\n');
try {
  await page.goto('http://localhost:5400/demos/vr-panoramas', { waitUntil: 'networkidle' });
  
  // Wait a bit for any async loading
  await page.waitForTimeout(5000);
  
  // Check canvas state
  const canvasState = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return { found: false };
    
    const style = window.getComputedStyle(canvas);
    return {
      found: true,
      visible: style.display !== 'none' && style.visibility !== 'hidden',
      width: canvas.width,
      height: canvas.height,
      display: style.display,
      visibility: style.visibility,
      opacity: style.opacity
    };
  });
  
  console.log('\n=== Canvas State ===');
  console.log(canvasState);
  
  // Check for player object
  const playerState = await page.evaluate(() => {
    return {
      motionExists: typeof window.motion !== 'undefined',
      playerExists: typeof window.motion?.player !== 'undefined',
      framesRendered: window.motion?.frames || 0
    };
  });
  
  console.log('\n=== Player State ===');
  console.log(playerState);
  
  if (failedResources.length > 0) {
    console.log('\n=== Failed Resources ===');
    failedResources.forEach(r => console.log(`${r.status}: ${r.url}`));
  }
  
  // Try to get any error messages from the page
  const errorText = await page.evaluate(() => {
    const errors = Array.from(document.querySelectorAll('.error, [role="alert"]'));
    return errors.map(e => e.textContent).join('\n');
  });
  
  if (errorText) {
    console.log('\n=== Page Errors ===');
    console.log(errorText);
  }
  
} catch (err) {
  console.error('\nPage load error:', err.message);
}

await browser.close();
