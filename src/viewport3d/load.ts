import { transport } from "../transport";

/** A project asset through the app, or a bundled file of the same path in the preview. */
export async function loadAsset(path: string): Promise<string | null> {
  const stored = await transport.assetPreview(path);
  if (stored) return stored;
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}${path}`);
    const blob = await response.blob();
    if (!response.ok || !blob.type.startsWith("image/")) return null;
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}
