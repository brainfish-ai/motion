import type { Page } from "@playwright/test";

type Loop = { raf: number; tick: FrameRequestCallback };

/**
 * Screenshot `selector` without waiting for it to be "stable".
 *
 * On software GPUs (SwiftShader, lavapipe) a continuously rendering player can
 * keep a locator screenshot waiting forever for the element to be stable, so
 * take a page screenshot clipped to the element instead.
 *
 * `pause` also stops the player's frame loop while capturing (the last
 * presented frame stays on the canvas) and restarts it afterwards. Only use it
 * for scenes heavy enough to starve the compositor (the film() test): tests
 * that compare frames before and after a change should not pause.
 */
export async function stillShot(page: Page, selector: string, options: { path?: string; timeout?: number; pause?: boolean } = {}): Promise<Buffer> {
  // Pause before locator work: on SwiftShader/WebGL2, a heavy continuous
  // draw loop can starve Playwright's boundingBox until the test times out.
  if (options.pause) {
    await page.evaluate(() => {
      const p = window.motion?.player as unknown as Loop | undefined;
      if (p) cancelAnimationFrame(p.raf);
    });
  }
  try {
    const clip = await page.locator(selector).boundingBox({ timeout: options.timeout ?? 90_000 });
    if (!clip) throw new Error(`stillShot: ${selector} is not visible`);
    return await page.screenshot({ clip, path: options.path, timeout: options.timeout ?? 90_000 });
  } finally {
    if (options.pause) {
      await page.evaluate(() => {
        const p = window.motion?.player as unknown as Loop | undefined;
        if (p) p.raf = requestAnimationFrame(p.tick);
      });
    }
  }
}
