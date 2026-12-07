import type { Page } from "@playwright/test";

type Loop = { raf: number; tick: FrameRequestCallback };

/**
 * Screenshot `selector` as a still frame.
 *
 * On software GPUs (SwiftShader, lavapipe) a continuously rendering player can
 * starve the compositor: a locator screenshot then waits forever for the
 * element to be "stable", and even a page screenshot can time out. So stop the
 * player's frame loop (the last presented frame stays on the canvas), take a
 * page screenshot clipped to the element, and start the loop again.
 */
export async function stillShot(page: Page, selector: string, options: { path?: string; timeout?: number } = {}): Promise<Buffer> {
  await page.evaluate(() => {
    const p = window.motion?.player as unknown as Loop | undefined;
    if (p) cancelAnimationFrame(p.raf);
  });
  try {
    const clip = await page.locator(selector).boundingBox();
    if (!clip) throw new Error(`stillShot: ${selector} is not visible`);
    return await page.screenshot({ clip, path: options.path, timeout: options.timeout ?? 90_000 });
  } finally {
    await page.evaluate(() => {
      const p = window.motion?.player as unknown as Loop | undefined;
      if (p) p.raf = requestAnimationFrame(p.tick);
    });
  }
}
