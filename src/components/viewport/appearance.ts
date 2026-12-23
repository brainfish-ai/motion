// Maps scene state to CSS effects over the pre-rendered image. Every effect is measured against
// the sample's seeded values, so an untouched scene shows the render exactly as designed.

import { loadSeed, PROJECT_IDS } from "../../engine/seeds";
import type { SceneDocument, SceneObject, Vec3 } from "../../engine/types";

const references = new Map<string, SceneDocument>();
for (const id of PROJECT_IDS) {
  const doc = loadSeed(id)!.document;
  if (doc.render_asset) references.set(doc.render_asset, doc);
}

export const referenceFor = (doc: SceneDocument) => references.get(doc.render_asset ?? "") ?? doc;

export const assetUrl = (asset: string) => `${import.meta.env.BASE_URL}${asset.replace(/^\//, "")}`;

/** Position of an animated track at a frame, or `null` when the object has no such track. */
export function sample(doc: SceneDocument, object: string, property: string, frame: number): number | null {
  const keys = doc.timeline.tracks.find((t) => t.object === object && t.property === property)?.keys;
  if (!keys?.length) return null;
  if (frame <= keys[0].frame) return keys[0].value;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (frame <= b.frame) {
      const t = (frame - a.frame) / (b.frame - a.frame);
      const eased = t * t * (3 - 2 * t);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return keys[keys.length - 1].value;
}

/** How far a track has moved from its value at the frame the render was made. */
export function animated(doc: SceneDocument, object: string, property: string, frame: number): number {
  const now = sample(doc, object, property, frame);
  const rest = sample(doc, object, property, 36);
  return now === null || rest === null ? 0 : now - rest;
}

export function delta(object: SceneObject, reference: SceneObject | undefined) {
  const zero: Vec3 = [0, 0, 0];
  if (!reference) return { position: zero, rotation: zero, scale: 1 };
  const diff = (a: Vec3, b: Vec3) => a.map((v, i) => v - b[i]) as Vec3;
  const volume = (s: Vec3) => Math.cbrt(Math.abs(s[0] * s[1] * s[2]));
  return {
    position: diff(object.transform.position, reference.transform.position),
    rotation: diff(object.transform.rotation, reference.transform.rotation),
    scale: volume(object.transform.scale) / volume(reference.transform.scale),
  };
}

/** Screen offset, in percent of the image, for a position change in metres. */
export const screenOffset = (position: Vec3): [number, number] => [
  position[0] * 107 + position[2] * 40,
  -position[1] * 190,
];

export interface LightLayer {
  key: string;
  x: number;
  y: number;
  color: string;
  opacity: number;
  blend: "soft-light" | "multiply" | "color";
}

const kelvinColor = (k: number, base: number) => (k < base ? "#ff9d4a" : "#77b4ff");

export function lighting(doc: SceneDocument, frame: number) {
  const reference = referenceFor(doc);
  const layers: LightLayer[] = [];
  let brightness = 2 ** ((doc.post.exposure_ev - reference.post.exposure_ev) * 0.75);

  for (const light of doc.objects.filter((o) => o.light)) {
    const rest = reference.objects.find((o) => o.id === light.id);
    if (!rest?.light || !light.light) continue;
    const key = light.id === reference.objects.find((o) => o.light)?.id;
    const anchor = light.anchor ?? [50, 10];
    const on = light.visible ? light.light.intensity + animated(doc, light.id, "intensity", frame) : 0;
    brightness *= 1 + (on - rest.light.intensity) * (key ? 0.34 : 0.14);

    const move = light.transform.position.map((v, i) => v - rest.transform.position[i]);
    const distance = Math.hypot(...move);
    if (distance > 0.01) {
      const x = anchor[0] + move[0] * 30;
      const y = anchor[1] - (move[1] * 24 + move[2] * 6);
      const strength = Math.min(0.85, distance * 0.6);
      layers.push({ key: `${light.id}-to`, x, y, color: "#fff4e0", opacity: strength, blend: "soft-light" });
      layers.push({
        key: `${light.id}-from`,
        x: anchor[0],
        y: anchor[1],
        color: "#000000",
        opacity: strength * 0.55,
        blend: "soft-light",
      });
    }
    const warmth = light.light.kelvin - rest.light.kelvin;
    if (Math.abs(warmth) > 20) {
      layers.push({
        key: `${light.id}-kelvin`,
        x: anchor[0] + move[0] * 30,
        y: anchor[1] + 20,
        color: kelvinColor(light.light.kelvin, rest.light.kelvin),
        opacity: Math.min(0.75, Math.abs(warmth) / 3200),
        blend: "soft-light",
      });
    }
  }
  return { brightness: Math.max(0.12, brightness), layers };
}

export function shadingFilter(shading: string): string {
  if (shading === "solid") return "grayscale(1) contrast(0.82) brightness(1.12)";
  if (shading === "lit") return "saturate(0.86) contrast(0.95)";
  return "";
}

/** CSS for a material region, relative to the material's seeded values. */
export function materialFilter(doc: SceneDocument, materialId: string) {
  const material = doc.materials.find((m) => m.id === materialId);
  const rest = referenceFor(doc).materials.find((m) => m.id === materialId);
  if (!material || !rest) return null;
  const rough = material.roughness - rest.roughness;
  const metal = material.metallic - rest.metallic;
  const aniso = material.anisotropy - rest.anisotropy;
  const bump = (material.bump ?? 0) - (rest.bump ?? 0);
  const tinted = material.base_color.toLowerCase() !== rest.base_color.toLowerCase();
  if (!tinted && Math.abs(rough) + Math.abs(metal) + Math.abs(aniso) + Math.abs(bump) < 0.005) return null;
  const filter = [
    `contrast(${(1 - rough * 0.75 + bump * 0.6 + aniso * 0.18).toFixed(3)})`,
    `brightness(${(1 - rough * 0.22 + metal * 0.12).toFixed(3)})`,
    `saturate(${(1 + metal * 0.7).toFixed(3)})`,
    rough > 0.04 ? `blur(${Math.min(1.8, rough * 2.4).toFixed(2)}px)` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { filter, tint: tinted ? material.base_color : null };
}
