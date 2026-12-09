import playwright from 'playwright';

const baseUrl = 'http://localhost:4173/vr-panoramas.html';

console.log('Launching browser to debug rendering...\n');
const browser = await playwright.chromium.launch({
  headless: true,
  args: [
    '--use-angle=swiftshader',
    '--use-gl=angle',
    '--disable-dev-shm-usage',
    '--no-sandbox'
  ]
});

const page = await browser.newPage({
  viewport: { width: 1280, height: 720 }
});

// Collect console logs
const consoleLogs = [];
page.on('console', msg => {
  consoleLogs.push(`[${msg.type()}] ${msg.text()}`);
});

// Collect network errors
const networkErrors = [];
page.on('requestfailed', request => {
  networkErrors.push(`${request.failure().errorText}: ${request.url()}`);
});

// Collect 404s
page.on('response', response => {
  if (response.status() === 404) {
    networkErrors.push(`404: ${response.url()}`);
  }
});

await page.goto(baseUrl);
await page.waitForTimeout(5000);

// Check WebGL capabilities
const webglInfo = await page.evaluate(() => {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) return { error: 'WebGL2 not available' };
  
  return {
    renderer: gl.getParameter(gl.RENDERER),
    vendor: gl.getParameter(gl.VENDOR),
    version: gl.getParameter(gl.VERSION),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxCombinedTextureUnits: gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS),
  };
});

// Check canvas state
const canvasState = await page.evaluate(() => {
  const canvas = document.getElementById('view');
  if (!canvas) return { error: 'Canvas not found' };
  
  return {
    width: canvas.width,
    height: canvas.height,
    clientWidth: canvas.clientWidth,
    clientHeight: canvas.clientHeight
  };
});

console.log('=== WebGL2 Capabilities ===');
console.log(JSON.stringify(webglInfo, null, 2));

console.log('\n=== Canvas State ===');
console.log(JSON.stringify(canvasState, null, 2));

console.log('\n=== Console Logs ===');
consoleLogs.forEach(log => console.log(log));

console.log('\n=== Network Errors ===');
if (networkErrors.length === 0) {
  console.log('No network errors');
} else {
  networkErrors.forEach(err => console.log(err));
}

// Check if panorama textures loaded
const textureStatus = await page.evaluate(() => {
  const logs = window.console.logs || [];
  return { hasLogs: logs.length > 0 };
});

console.log('\n=== Texture Status ===');
console.log(JSON.stringify(textureStatus, null, 2));

await page.screenshot({ path: '/tmp/debug-screenshot.png' });
console.log('\n=== Screenshot saved to /tmp/debug-screenshot.png ===');

await browser.close();
