/** jsDelivr URL of the published package's dist/ folder. */
export declare const CDN: string

export declare class AssetError extends Error {
  /** JSON Pointer to the `asset` that failed. */
  path: string
  fix: string
}

/** URL of a file in the package's dist/ folder (`index.json`, `thumbnails/street/bench-park.png`). */
export declare function assetUrl(file: string, base?: string): string

export interface ResolveOptions {
  /** Where dist/ is served from. Default: {@link CDN}. */
  base?: string
  fetch?: typeof globalThis.fetch
}

/**
 * Replace every top-level node's `asset` with the library's prebuilt scene
 * JSON (prefab, materials, lights, sky). Seeds, params, tints, material
 * overrides and LODs need `motion-sdk assets resolve`.
 */
export declare function resolveAssets<S extends object>(
  scene: S,
  options?: ResolveOptions
): Promise<{ scene: S; notes: string[] }>
