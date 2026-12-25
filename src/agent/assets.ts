// Recognising image requests and describing their state. Generation itself happens in
// crates/studio-agent; the browser preview never calls a provider.

import type { AssetKind, AssetStep, TurnRequest } from "../engine/types";
import { chain, providerOf, type ModelRef, type Routing } from "./routing";

export interface AssetIntent {
  kind: AssetKind;
  width: number;
  height: number;
}

const KINDS: [AssetKind, string[]][] = [
  ["albedo", ["albedo", "base color map"]],
  ["normal", ["normal map"]],
  ["roughness", ["roughness map"]],
  ["metallic", ["metallic map", "metalness map"]],
  ["detail", ["detail map"]],
  ["decal", ["decal"]],
  ["concept", ["concept sheet", "concept art", "reference sheet"]],
  ["sky", ["hdri", "skybox", "sky"]],
  ["texture", ["texture"]],
];

/** Mirrors `assets::intent` in Rust. Both are tested against `fixtures/asset-intents.json`. */
export function assetIntent(prompt: string): AssetIntent | null {
  const spaced = ` ${prompt
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ")} `;
  const has = (phrase: string) => spaced.includes(` ${phrase} `);
  const asks = ["generate", "create", "paint", "draw", "design", "make a", "make an", "make me"].some(has);
  if (!asks) return null;
  const kind = KINDS.find(([, phrases]) => phrases.some(has))?.[0];
  if (!kind) return null;
  const edge = has("4k") ? 4096 : has("2k") || kind === "sky" ? 2048 : 1024;
  return { kind, width: edge, height: kind === "sky" ? edge / 2 : edge };
}

export interface ChainKey extends ModelRef {
  label: string;
  /** Whether this entry could be called now: a key is stored, or none is needed. */
  ready: boolean;
  needsKey: boolean;
}

/** Key state along a media role fallback chain (`asset_gen` or `svg_gen`). Holds no key material, only yes or no. */
export function roleChain(routing: Routing, role: "asset_gen" | "svg_gen", keys: Record<string, boolean>): ChainKey[] {
  return chain(routing, role).map((target) => {
    const provider = providerOf(routing, target.provider);
    const needsKey = !!provider?.needs_key;
    return {
      ...target,
      label: provider?.label ?? target.provider,
      needsKey,
      ready: !!provider && (!needsKey || !!keys[provider.id]),
    };
  });
}

/** Key state along the asset fallback chain. Holds no key material, only yes or no. */
export function assetChain(routing: Routing, keys: Record<string, boolean>): ChainKey[] {
  return roleChain(routing, "asset_gen", keys);
}

/** The preview cannot hold a key, so an image request ends in an explicit non-result. */
export function previewAssetTurn(
  routing: Routing,
  thread: string,
  prompt: string,
  image: AssetIntent,
): TurnRequest {
  const primary = chain(routing, "asset_gen")[0] ?? { provider: "", model: "" };
  const step: AssetStep = {
    ...image,
    prompt: prompt.trim(),
    status: "needs_key",
    ...primary,
    path: null,
    cost_usd: null,
    latency_ms: 0,
    message: primary.model
      ? "The browser preview holds no API keys, so no request was sent"
      : "No model is assigned to Asset Generation",
  };
  return {
    thread,
    prompt,
    reply: `No ${image.kind} image was generated. ${step.message}. Image generation runs in the desktop app with a key from Models & Providers.`,
    commands: [],
    title: `Request ${image.kind} image`,
    provider: "local rules",
    verify_source: "scene rule check · local",
    cost_usd: 0,
    assets: [step],
  };
}
