// Captures the five reference screens and one live edit at 2880×1800, then the densest
// screens in the smallest supported window.
//   node scripts/screenshots.mjs [output-dir]
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { ensureServer, launch, newPage, open, ROOT } from "./lib/app.mjs";

const out = resolve(process.argv[2] ?? `${ROOT}artifacts/qa`);
const LAMP = "?project=architectural-desk-lamp";

const SHOTS = [
  ["01-bot-first-mode", `${LAMP}&mode=bot`],
  ["02-pro-studio-mode", `${LAMP}&mode=studio`],
  ["03-nodes-and-code", `${LAMP}&mode=nodes`],
  ["04-model-config", `${LAMP}&mode=bot&modal=models`],
  ["05-project-launcher", ""],
  [
    "06-live-edit",
    `${LAMP}&mode=bot`,
    async (page) => {
      const input = page.getByLabel("Message Motion Bot");
      await input.fill("Set brass roughness to 0.6, knurl pitch 1.4 mm and move the softbox right");
      await input.press("Enter");
      await page.locator("[data-turn]").nth(1).waitFor();
      await page.waitForTimeout(900);
    },
  ],
  ["bot-1024x700", `${LAMP}&mode=bot`, null, { width: 1024, height: 700 }],
  ["studio-1024x700", `${LAMP}&mode=studio`, null, { width: 1024, height: 700 }],
  ["models-1024x700", `${LAMP}&mode=bot&modal=models`, null, { width: 1024, height: 700 }],
];

await mkdir(out, { recursive: true });
const stop = await ensureServer();
const browser = await launch();
let failed = false;
try {
  for (const [name, query, act, viewport] of SHOTS) {
    const { context, page, errors } = await newPage(browser, { deviceScaleFactor: 2, ...(viewport && { viewport }) });
    await open(page, query);
    await act?.(page);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${out}/${name}.png` });
    console.log(`${out}/${name}.png`);
    if (errors.length) {
      console.error(`${name}: ${errors.join("\n")}`);
      failed = true;
    }
    await context.close();
  }
} finally {
  await browser.close();
  stop();
}
process.exit(failed ? 1 : 0);
