// Which wasm bundle a scene needs. Pure, so tests run it without a browser.

/** Whether a scene uses visual-language (`print`) features (`webgpu-print` / `webgl-print`). */
export function needsPrint(json: string): boolean {
  return /"(cel|hidden_line|riso|(ink|halftone|dither)_mode|depth_contour|tilt|plane_normal|roughness_stretch|ripples|puddles|hold_fps|stage|ao|light_size)"\s*:|"fog"\s*:\s*\{[^{}]*"(start|max_opacity|shafts|shaft_color|anisotropy)"\s*:/.test(
    json,
  );
}
