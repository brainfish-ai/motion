/**
 * @motion-sdk/plugin-img2scene: rebuild a hard-surface prop from one
 * reference photo as a typed Motion SDK scene.
 *
 * The loop (the `motion-sdk-img2scene` skill teaches it): block the prop out
 * from primitives, match its form, then its materials, and after every pass
 * run `motion-sdk img2scene compare scene.json reference.png` (or
 * `compare()` from `@motion-sdk/plugin-img2scene/node`). The compare
 * renders the scene headless at the photo's size, reports silhouette IoU,
 * palette ΔE and a perceptual hash, writes a side-by-side sheet and lists
 * the biggest differences as edits. Your own look at the sheet decides.
 *
 * ```ts
 * import { backdrop, propScene, referenceCamera } from "@motion-sdk/plugin-img2scene";
 *
 * export const scene = propScene({
 *   reference: { width: 512, height: 512 },
 *   camera: referenceCamera({ distance: 9, fov: 25, elevation: 10 }),
 *   materials: { glaze: { preset: "ceramic", color: "#c4542c" } },
 *   nodes: { body: { mesh: mesh({ cylinder: { radius: 0.8, height: 1.9 } }, { material: "glaze" }) } },
 * });
 * ```
 *
 * Browser-safe: no Node APIs here (those are in `./node`).
 */
import { custom, defineScene, expect, key, track } from "@motion-sdk/scene";
import type { Camera, Color, CustomCheck, Environment, Lighting, Scene, Track, Vec3 } from "@motion-sdk/scene";
import { definePlugin } from "@motion-sdk/scene/plugin";
import { meshModel, meshScene } from "./mesh.ts";

/** Pixel size of the reference photo. */
export interface ReferenceSize {
  width: number;
  height: number;
}

/** The default photo backdrop: a seamless light grey. */
export const BACKDROP: Color = "#d9d9d9";

export interface ReferenceCameraOptions {
  /** Distance from the target in world units. */
  distance: number;
  /** Vertical field of view in degrees (default 25: a product lens, little perspective). */
  fov?: number;
  /** Degrees above the target's horizon (positive looks down onto the prop). */
  elevation?: number;
  /** Degrees around +y, 0 looking from +z (positive swings the camera to the right). */
  azimuth?: number;
  /** What the camera looks at (default the origin). */
  target?: Vec3;
}

const rad = (d: number) => (d * Math.PI) / 180;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * A still camera placed by distance, elevation and azimuth around a target:
 * the numbers you read off a product photo.
 */
export function referenceCamera(o: ReferenceCameraOptions): Camera {
  const target = o.target ?? [0, 0, 0];
  const el = rad(o.elevation ?? 0);
  const az = rad(o.azimuth ?? 0);
  const position: Vec3 = [
    r3(target[0] + o.distance * Math.sin(az) * Math.cos(el)),
    r3(target[1] + o.distance * Math.sin(el)),
    r3(target[2] + o.distance * Math.cos(az) * Math.cos(el)),
  ];
  return { position, target: [...target], fov: o.fov ?? 25 };
}

/** World units the frame is tall at `distance` with vertical `fov`: for turning photo fractions into sizes. */
export function frameHeight(distance: number, fov = 25): number {
  return 2 * distance * Math.tan(rad(fov) / 2);
}

/** A plain backdrop matching the photo's, so the compare can mask both the same way. */
export function backdrop(color: Color = BACKDROP): Environment {
  return { background: { solid: color } };
}

export interface PropSceneOptions {
  reference: ReferenceSize;
  camera: Camera;
  nodes: NonNullable<Scene["nodes"]>;
  materials?: Scene["materials"];
  /** Default `{ rig: "studio_soft" }`, the even light of a product photo. */
  lighting?: Lighting;
  /** Backdrop colour (default {@link BACKDROP}). */
  backdrop?: Color;
  timeline?: Scene["timeline"];
  exports?: Scene["exports"];
  post?: Scene["post"];
}

/**
 * A prop scene framed like its reference: canvas at the photo's size, a flat
 * backdrop (no vignette or bloom, so the compare masks it cleanly) and a
 * light rig.
 */
export function propScene(o: PropSceneOptions): Scene {
  return defineScene({
    canvas: { width: o.reference.width, height: o.reference.height, fps: 30 },
    camera: o.camera,
    lighting: o.lighting ?? { rig: "studio_soft" },
    environment: backdrop(o.backdrop),
    // No vignette or bloom: the backdrop must stay one flat colour for the mask.
    post: { vignette: 0, bloom: 0, ...o.post },
    ...(o.materials ? { materials: o.materials } : {}),
    nodes: o.nodes,
    timeline: o.timeline ?? { duration: 1 },
    ...(o.exports ? { exports: o.exports } : {}),
  });
}

/** One full turn of `node` around +y over `seconds`: the showcase loop once it matches. */
export function turntable(node: string, seconds = 6): Track {
  return track(node, "rotation", [key(0, [0, 0, 0], "linear"), key(seconds, [0, 360, 0])]);
}

/** The prop stays inside the frame (less `margin`, a fraction of the frame). */
export function propInFrame(node: string, margin = 0.02) {
  return expect(node).staysInFrame({ margin });
}

/**
 * Cheap framing check without a GPU: the prop's on-screen bounds at time
 * `at` sit within `tol` (frame fractions) of the reference subject's bbox,
 * as `compare` reports it in `silhouette.bbox_reference`. Bounds come from
 * mesh boxes, so keep `tol` loose (default 0.06).
 */
export function matchesFraming(node: string, bbox: [number, number, number, number], options: { at?: number; tol?: number } = {}): CustomCheck {
  const tol = options.tol ?? 0.06;
  return custom(`${node} framed like the reference`, (trace) => {
    const b = trace.node(node).at(options.at ?? 0).bounds;
    if (!b) return { message: `${node} has nothing on screen`, hint: "check the camera and the prop's position" };
    const off = b.map((v, i) => r3(v - bbox[i]));
    if (off.every((d) => Math.abs(d) <= tol)) return true;
    return {
      message: `${node} bounds ${JSON.stringify(b.map(r3))} vs reference ${JSON.stringify(bbox)} (off by ${JSON.stringify(off)})`,
      hint: "move the camera or the prop until the bounds line up, then run compare",
    };
  });
}

/** The plugin, for `registerPlugins(img2scene)`. */
const img2scene = definePlugin({
  name: "img2scene",
  version: "0.1.0",
  description: "Rebuild a hard-surface prop from a reference photo as a typed scene, and compare renders with the photo.",
  package: "@motion-sdk/plugin-img2scene",
  skills: [
    {
      name: "motion-sdk-img2scene",
      path: "skills/motion-sdk-img2scene/SKILL.md",
      description: "Rebuild an object from one photo in staged passes (blockout, form, materials), comparing each render with the photo.",
    },
  ],
  helpers: { referenceCamera, frameHeight, backdrop, propScene, turntable, meshModel, meshScene },
  cli: {
    bin: "motion-sdk-img2scene",
    commands: [
      {
        name: "compare",
        usage: "motion-sdk img2scene compare scene.json reference.png [--t 0] [--sheet sheet.png] [--render render.png]",
        description: "Render the scene at the reference's size; print silhouette IoU, palette ΔE, pHash and next edits as JSON; write a side-by-side sheet.",
      },
      {
        name: "metrics",
        usage: "motion-sdk img2scene metrics reference.png render.png [--sheet sheet.png]",
        description: "Compare two existing images (no GPU).",
      },
      { name: "info", usage: "motion-sdk img2scene info", description: "Print the plugin manifest as JSON." },
    ],
  },
  checks: { propInFrame, matchesFraming },
});

export default img2scene;
export { img2scene };

export { meshModel, meshScene };
export type { MeshModel, MeshModelOptions, MeshSceneOptions } from "./mesh.ts";
