// The prebuilt player, served from public/player by scripts/build-player.mjs.

import type { PlayerManifest } from "./budget";
import type { ZipEntry } from "./zip";

export const BUILD_PLAYER = "The web player is not built. Run `npm run player` in apps/studio, then check again.";

const url = (path: string) => `${import.meta.env.BASE_URL}player/${path}`;

export async function loadManifest(): Promise<PlayerManifest> {
  try {
    const response = await fetch(url("manifest.json"), { cache: "no-store" });
    // A dev server answers a missing file with the app's own page, so parsing is the real test.
    const manifest = (await response.json()) as PlayerManifest;
    if (response.ok && manifest.format === 1) return manifest;
  } catch {
    // Reported below.
  }
  throw new Error(BUILD_PLAYER);
}

export async function loadPlayer(manifest: PlayerManifest): Promise<ZipEntry[]> {
  return Promise.all(
    manifest.files.map(async ({ path, bytes }) => {
      const response = await fetch(url(path), { cache: "no-store" });
      const data = new Uint8Array(await response.arrayBuffer());
      if (!response.ok || data.length !== bytes) throw new Error(`${path} does not match the player's manifest. ${BUILD_PLAYER}`);
      return { path, data };
    }),
  );
}
