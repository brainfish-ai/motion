// Where every asset in a build comes from.

import { isProceduralTexture } from "../engine/scene";
import type { AssetStep, SceneDocument } from "../engine/types";

/** The images Motion Studio ships in public/assets. */
export const BUNDLED_IMAGES: ReadonlySet<string> = new Set(
  [
    "four-view.jpg",
    "hero-lamp.jpg",
    "lamp-base.png",
    "lamp-knob-plate.png",
    "lamp-knob.png",
    "pavilion.jpg",
    "speaker.jpg",
    "storybook.jpg",
    "watch.jpg",
    "wayfarer.jpg",
  ].map((name) => `assets/${name}`),
);

export type Origin = "procedural" | "authored" | "bundled" | "generated" | "unknown" | "remote";

export interface Asset {
  /** What uses it: a material, the sky or an SVG object. */
  where: string;
  source: string;
  origin: Origin;
}

const OUTSIDE = /(?:href\s*=\s*["']|url\(\s*["']?|@import\s+["'])\s*(?:https?:)?\/\//i;

function originOf(source: string, generated: ReadonlySet<string>): Origin {
  const src = source.trim();
  if (src.startsWith("<")) return OUTSIDE.test(src) ? "remote" : "authored";
  if (/^(?:https?:)?\/\//i.test(src)) return "remote";
  if (isProceduralTexture(src)) return "procedural";
  if (generated.has(src)) return "generated";
  if (BUNDLED_IMAGES.has(src)) return "bundled";
  return "unknown";
}

export function assetsOf(doc: SceneDocument, steps: readonly AssetStep[] = []): Asset[] {
  const generated = new Set(steps.filter((s) => s.path && (s.status === "generated" || s.status === "cached")).map((s) => s.path!));
  const found: [where: string, source: string][] = [];
  for (const material of doc.materials) {
    for (const [slot, source] of Object.entries(material.textures ?? {})) {
      if (typeof source === "string" && source) found.push([`${material.name} (${slot})`, source]);
    }
  }
  if (doc.environment?.sky_asset) found.push(["Sky", doc.environment.sky_asset]);
  for (const object of doc.objects) if (object.svg) found.push([object.name, object.svg.src]);
  return found.map(([where, source]) => ({ where, source, origin: originOf(source, generated) }));
}

const shorten = (source: string) =>
  source.startsWith("<") ? "inline drawing" : source.startsWith("data:") ? "embedded image" : source.length > 60 ? `${source.slice(0, 57)}…` : source;

const NOTE: Record<Origin, string> = {
  procedural: "generated from code",
  authored: "drawn in the project",
  bundled: "ships with Motion Studio",
  generated: "made by an image model; check its terms allow publishing",
  unknown: "no licence on record; make sure you may publish it",
  remote: "loads from another server",
};

export const assetLine = (asset: Asset): string => `${asset.where}: ${shorten(asset.source)}, ${NOTE[asset.origin]}`;
