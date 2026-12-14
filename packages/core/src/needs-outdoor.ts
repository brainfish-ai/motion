// Which wasm bundle a scene needs. Pure, so tests run it without a browser.

/**
 * Whether a scene uses outdoor worlds: `blade` geometry, `mesh.wind` /
 * `environment.wind`, hemisphere lights, height fog, terrain valleys and
 * bowls, scatter height limits, or `custom_shader` hooks (cheap, may
 * over-report). Those scenes load the opt-in outdoor bundle
 * (`webgpu-outdoor` / `webgl-outdoor`).
 */
export function needsOutdoor(json: string): boolean {
  return /"(blade|hemisphere|height_falloff|min_y|max_y|custom_shader)"\s*:|"(valley|bowl)"\s*:\s*\{|"wind"\s*:\s*(true|\{)|"fog"\s*:\s*\{[^{}]*"height"\s*:/.test(
    json,
  );
}
