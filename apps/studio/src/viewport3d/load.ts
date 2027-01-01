import { transport } from "../transport";
import { bundledAsset } from "./bundled";

/** A project asset through the app, or a bundled file of the same path in the preview. */
export async function loadAsset(path: string): Promise<string | null> {
  return (await transport.assetPreview(path)) ?? bundledAsset(path);
}
