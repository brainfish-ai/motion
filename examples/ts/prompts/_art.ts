/**
 * The shared art direction for every prompt in the library (see lib/prompts.mjs).
 * One palette, one type scale, one grid, one light rig, one easing family.
 *
 * Palette: two neutrals and one accent. Ink and bone carry everything; the
 * accent marks the single thing the viewer should look at.
 * Type: display_black for the one big idea (about a fifth of the frame
 * height, tracked tight), inter for copy, jetbrains_mono caps for small
 * labels on the grid. Few sizes, big jumps between them.
 * Grid: a 6 percent margin; text is flush left on the margin, never centred
 * by default; at least 40 percent of the frame stays empty.
 * Light: a warm soft key from the upper left, a cool rim from behind, low
 * ambient, soft shadows on a real floor. No neon, no glow orbs.
 * Camera: 28 to 34 degree lenses, one eased move per shot, holds at both ends.
 */
import type { Lighting, Material, Node, PostFx, Vec3 } from "@motion-sdk/scene";

export const ink = "#0e0e0c";
export const ink2 = "#1b1a17";
export const bone = "#ece7dd";
export const stone = "#8c877e";
export const hairline = "#3a3833";
export const accent = "#ff4a1c";

/** Unlit text materials (copy reads as print, not as a lit object). */
export const textMaterials: Record<string, Material> = {
  t_bone: { color: bone, unlit: true },
  t_ink: { color: ink, unlit: true },
  t_stone: { color: stone, unlit: true },
  t_accent: { color: accent, unlit: true },
  t_rule: { color: hairline, unlit: true },
};

/** Lit surfaces. */
export const surfaces: Record<string, Material> = {
  s_ink: { color: ink2, roughness: 0.85 },
  s_floor: { color: "#1c1b18", roughness: 0.9, specular: 0.12 },
  s_cyc: { color: "#d9d3c7", roughness: 0.92, specular: 0.15, emissive: bone, emissive_intensity: 0.32 },
  s_bone: { preset: "ceramic", color: bone },
  s_accent: { color: accent, roughness: 0.45 },
  s_metal: { preset: "brushed_metal", color: "#d9d4ca" },
};

/** Warm key, cool rim, low fill, soft shadows. `rig: null` so the default studio rig is not added on top. */
export function light(intensity = 1): Lighting {
  return {
    rig: null,
    lights: {
      fill: { ambient: { color: "#e9e4da", intensity: 0.15 * intensity } },
      key: { directional: { direction: [0.55, -0.75, -0.4], color: "#fff1e2", intensity: 1.7 * intensity, cast_shadows: true } },
      rim: { directional: { direction: [-0.35, -0.3, 0.88], color: "#d6e0ff", intensity: 1.2 * intensity } },
    },
    shadows: { softness: 0.8 },
  };
}

/** Restrained post: neutral tone mapping (palette hexes render as written), a little grain and vignette, tight bloom only for real lights. */
export function post(extra: PostFx = {}): PostFx {
  return { tone_mapping: "neutral", grain: 0.05, vignette: 0.18, bloom: 0.1, bloom_threshold: 1.2, grade: { contrast: 1.06, saturation: 0.9 }, ...extra };
}

/** Grid for an orthographic 16:9 frame with ortho_height 10 (x from -8.89 to 8.89). */
export const grid = { left: -7.82, right: 7.82, top: 4.2, bottom: -4.2, col: 15.64 / 12 };
/** Type scale for ortho_height 10 (multiply by frameHeight / 10 elsewhere). */
export const type = { display: 2.2, headline: 0.8, body: 0.3, label: 0.18 };

/** A small monospace caps label. */
export function label(content: string, position: Vec3, material = "t_stone", size = type.label, align: "left" | "right" | "center" = "left"): Node {
  return { transform: { position }, text: { content: content.toUpperCase(), font: "jetbrains_mono", size, align, letter_spacing: 0.14, material } };
}

/** A hairline rule from x0 to x1 at y (flat box, unlit). */
export function rule(x0: number, x1: number, y: number, z = 0, material = "t_rule", weight = 0.012): Node {
  return { transform: { position: [(x0 + x1) / 2, y, z] }, mesh: { geometry: { box: { size: [Math.abs(x1 - x0), weight, 0.001] } }, material } };
}

/** Keep only the materials the nodes use (the shared palette defines more than one scene needs). */
export function used<S extends { materials?: Record<string, Material>; nodes?: Record<string, Node> }>(scene: S): S {
  const names = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "material" && typeof x === "string") names.add(x); else walk(x); }
  };
  walk(scene.nodes);
  const materials = Object.fromEntries(Object.entries(scene.materials ?? {}).filter(([k]) => names.has(k)));
  return { ...scene, materials };
}
