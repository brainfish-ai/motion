/**
 * Pip the fox: one rigged, textured glTF for examples/ts/film-little-star.ts.
 *
 * The model is GENERATED, not hand-authored. It was made with Microsoft TRELLIS v1
 * (microsoft/TRELLIS-image-large, MIT code and weights) from Ajain Vivek's own character
 * reference plus AI-generated helper views of the same character (front, three-quarter,
 * side, back) using TRELLIS's multi-image mode. It was then auto-rigged headless in Blender
 * with packages/plugin-img2scene/backends/blender_autorig.py. Neither the reference nor the
 * helper views are in this repo. Licence caveat: the self-hosted texture bake used nvdiffrast
 * and diff-gaussian-rasterization, which have non-commercial licences, so this asset needs
 * legal sign-off before any public or commercial use. See apps/docs/public/showcase/fox/LICENSE.md.
 *
 * - `pip-fox.glb`: one skinned mesh (12k triangles, 16 bones: root, hips, spine, chest,
 *   neck, head, ears, arms, thighs, two tail bones), clips `idle` (2 s breathing bob and
 *   tail sway), `wave` (1 s, the raised left paw) and `ear_twitch` (3 s, one twitch per ear).
 *   Faces +z. Its texture is left out of the GLB (Motion maps textures through the scene).
 * - `pip-fox-basecolor.jpg`: the 1024 px base colour, face and fur painted in.
 *
 * The face is painted into the texture, so Pip has no shape-key expressions: act with the
 * head (`model.bones` drives the `head` joint from a scene node, layered on the clip), the
 * clips and whole-body moves.
 */
import type { Material, Texture, Vec3 } from "@motion-sdk/scene";

/** Where the docs site serves the fox files (apps/docs/public/showcase/fox). */
export const FOX = "/showcase/fox";
export const FOX_GLB = `${FOX}/pip-fox.glb`;

/** The model's fitted height in metres (ear tips), matching the storybook sets. */
export const FOX_FIT = 1.75;

/** The `head` joint at that fit, in the model's space (for a look node the head turns about). */
export const FOX_HEAD_JOINT: Vec3 = [-0.078, 0.927, 0.017];

/** The clips in the file. */
export type FoxClip = "idle" | "wave" | "ear_twitch";
/** Seconds into `ear_twitch` where the left ear flicks (the right one follows ~0.7 s later). */
export const EAR_TWITCH_AT = 1.67;

export const foxTextures: Record<string, Texture> = { fox_base: { src: `${FOX}/pip-fox-basecolor.jpg` } };
export const foxMaterials: Record<string, Material> = { fox: { roughness: 0.85, metalness: 0, map: { texture: "fox_base" } } };
