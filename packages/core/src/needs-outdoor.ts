// Which wasm bundle a scene needs. Pure, so tests run it without a browser.

// `wind` matches `mesh.wind: true` and `environment.wind` ({ amount, speed }),
// not a cloth's own wind ({ direction, strength, turbulence }), which the
// physics bundle simulates and the outdoor bundle can't.
const OUTDOOR =
  /"(blade|hemisphere|min_y|max_y|custom_shader)"\s*:|"(valley|bowl)"\s*:\s*\{|"wind"\s*:\s*true|"wind"\s*:\s*\{[^{}]*"(amount|speed)"\s*:/;
const HEIGHT_FOG = /"height_falloff"\s*:|"fog"\s*:\s*\{[^{}]*"height"\s*:/;

/**
 * Whether a scene uses outdoor worlds: `blade` geometry, `mesh.wind` /
 * `environment.wind`, hemisphere lights, height fog, terrain valleys and
 * bowls, scatter height limits, or `custom_shader` hooks (cheap, may
 * over-report). Those scenes load the opt-in outdoor bundle
 * (`webgpu-outdoor` / `webgl-outdoor`). With `print` (the scene also needs
 * the print bundle, which draws height fog itself), height fog alone does
 * not count.
 */
export function needsOutdoor(json: string, print = false): boolean {
  return OUTDOOR.test(json) || (!print && HEIGHT_FOG.test(json));
}
