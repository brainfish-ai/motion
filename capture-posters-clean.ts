/**
 * Capture clean poster frames for Pip and Little Star demos.
 * Run with: npx tsx capture-posters-clean.ts
 */
import { chromium } from "@playwright/test";
import { writeFileSync } from "fs";

const demos = [
  { id: "pip", url: "http://localhost:5173/?demo=pip", time: 1.8, name: "pip" },
  { id: "film-little-star", url: "http://localhost:5173/?demo=film-little-star", time: 8.5, name: "film-little-star" },
];

(async () => {
  const browser = await chromium.launch({ 
    args: [
      "--use-angle=swiftshader",
      "--use-gl=angle",
      "--disable-gpu-driver-bug-workarounds",
      "--enable-unsafe-webgpu"
    ]
  });
  
  for (const demo of demos) {
    console.log(`\n📸 Capturing ${demo.id}...`);
    const page = await browser.newPage({ 
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });
    
    // Navigate and wait for scene to load
    await page.goto(demo.url);
    
    // Wait for canvas to appear
    await page.waitForSelector("canvas", { timeout: 60000 });
    
    // Additional wait for scene to fully load
    await page.waitForTimeout(5000);
    
    console.log(`  ✓ Canvas loaded`);
    
    // Hide UI by injecting CSS
    await page.addStyleTag({ content: `
      aside, header, .badge, button, .pill, [class*="ui"], [class*="hud"], [class*="controls"] {
        display: none !important;
      }
    ` });
    
    // Seek to target time
    await page.evaluate((t) => {
      const canvas = document.querySelector("canvas");
      if (canvas) {
        (canvas as any).dispatchEvent(new KeyboardEvent("keydown", { key: " " })); // pause
      }
      setTimeout(() => {
        const seek = (window as any).__seek || ((time: number) => {
          const player = (document.querySelector("canvas") as any)?._player;
          if (player?.seek) player.seek(time);
        });
        seek(t);
      }, 100);
    }, demo.time);
    
    await page.waitForTimeout(1000);
    
    console.log(`  ✓ Seeked to ${demo.time}s`);
    
    // Capture screenshot
    const screenshot = await page.screenshot({ 
      type: "png",
      fullPage: false,
      timeout: 5000
    });
    
    writeFileSync(`apps/docs/public/renders/demos/${demo.name}.png`, screenshot);
    console.log(`  ✓ Saved PNG`);
    
    // Sample pixel color from hat area (for Pip)
    if (demo.id === "pip") {
      const hatColor = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        if (!canvas) return null;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        
        // Sample from center-top area where hat should be
        const x = Math.floor(canvas.width * 0.5);
        const y = Math.floor(canvas.height * 0.35);
        const pixel = ctx.getImageData(x, y, 1, 1).data;
        
        return {
          r: pixel[0],
          g: pixel[1],
          b: pixel[2],
          hex: `#${pixel[0].toString(16).padStart(2, '0')}${pixel[1].toString(16).padStart(2, '0')}${pixel[2].toString(16).padStart(2, '0')}`,
          L: (0.2126 * pixel[0]/255 + 0.7152 * pixel[1]/255 + 0.0722 * pixel[2]/255).toFixed(2)
        };
      });
      
      if (hatColor) {
        console.log(`  📊 Hat color: RGB(${hatColor.r}, ${hatColor.g}, ${hatColor.b}) = ${hatColor.hex}, L = ${hatColor.L}`);
      }
    }
    
    await page.close();
  }
  
  await browser.close();
  console.log("\n✅ Done! Convert PNGs to WebP manually.");
})();
