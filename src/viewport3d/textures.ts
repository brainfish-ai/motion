// Loads bound project images and composites them into the maps the engine takes.

import type { Material, SceneDocument } from "../engine/types";
import { emptyLibrary, type MaterialMaps, type TextureLibrary } from "./compile";
import { hex } from "./color";

/** A project asset as a data URL, or `null` when it cannot be read. */
export type AssetLoader = (path: string) => Promise<string | null>;

const EDGE = 1024;
/** A label wraps the whole way round, in the body's lower middle. */
export const DEFAULT_DECAL_RECT: [number, number, number, number] = [0, 0.38, 1, 0.82];

const composites = new Map<string, Promise<string>>();

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

async function bitmap(url: string): Promise<ImageBitmap> {
  const blob = await (await fetch(url)).blob();
  return createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
}

function surface(width = EDGE, height = EDGE) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  return { canvas, ctx };
}

function cached(key: string, make: () => Promise<string>): Promise<string> {
  let found = composites.get(key);
  if (!found) {
    found = make();
    composites.set(key, found);
    found.catch(() => composites.delete(key));
    if (composites.size > 64) composites.delete(composites.keys().next().value!);
  }
  return found;
}

/** Albedo multiplied by the base colour, with the label laid over it. */
async function colourMap(base: string, albedo: string | null, decal: string | null, rect: number[]): Promise<string> {
  const { canvas, ctx } = surface();
  if (albedo) ctx.drawImage(await bitmap(albedo), 0, 0, EDGE, EDGE);
  else {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, EDGE, EDGE);
  }
  if (albedo && base.toLowerCase() !== "#ffffff") {
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, EDGE, EDGE);
    ctx.globalCompositeOperation = "source-over";
  }
  if (decal) {
    const [u0, v0, u1, v1] = rect;
    ctx.drawImage(await bitmap(decal), u0 * EDGE, v0 * EDGE, (u1 - u0) * EDGE, (v1 - v0) * EDGE);
  }
  return canvas.toDataURL("image/png");
}

/** glTF packing: green multiplies roughness and blue multiplies metalness. */
async function metalRough(roughness: string | null, metallic: string | null): Promise<string> {
  const read = async (url: string | null) => {
    const { ctx } = surface();
    if (!url) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, EDGE, EDGE);
    } else ctx.drawImage(await bitmap(url), 0, 0, EDGE, EDGE);
    return ctx.getImageData(0, 0, EDGE, EDGE).data;
  };
  const [rough, metal] = await Promise.all([read(roughness), read(metallic)]);
  const { canvas, ctx } = surface();
  const out = ctx.createImageData(EDGE, EDGE);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 255;
    out.data[i + 1] = rough[i];
    out.data[i + 2] = metal[i];
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return canvas.toDataURL("image/png");
}

async function average(url: string): Promise<string> {
  const { ctx } = surface(16, 8);
  ctx.drawImage(await bitmap(url), 0, 0, 16, 8);
  const data = ctx.getImageData(0, 0, 16, 8).data;
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
  return hex(sum[0] / 128, sum[1] / 128, sum[2] / 128);
}

/** Every asset path and value the textures depend on, so unrelated edits don't reload them. */
export function textureKey(doc: SceneDocument): string {
  return JSON.stringify([
    doc.materials.map((m) => (m.textures ? [m.id, m.textures, m.decal_rect, m.textures.albedo || m.textures.decal ? m.base_color : ""] : 0)),
    doc.environment?.sky_asset ?? null,
  ]);
}

export async function prepareTextures(doc: SceneDocument, load: AssetLoader): Promise<TextureLibrary> {
  const library = emptyLibrary();
  const sources = new Map<string, Promise<string | null>>();
  const source = (path: string | undefined) => {
    if (!path) return Promise.resolve(null);
    let found = sources.get(path);
    if (!found) {
      found = load(path).then((url) => {
        if (!url) library.missing.push(path);
        return url;
      });
      sources.set(path, found);
    }
    return found;
  };
  const register = (kind: string, key: string, src: string) => {
    const name = `${kind}_${hash(key)}`;
    library.textures[name] = { src, size: EDGE };
    return name;
  };

  const bind = async (material: Material) => {
    const textures = material.textures!;
    const maps: MaterialMaps = {};
    const [albedo, decal, normal, roughness, metallic] = await Promise.all(
      [textures.albedo, textures.decal, textures.normal, textures.roughness, textures.metallic].map(source),
    );
    if (albedo || decal) {
      const rect = material.decal_rect ?? DEFAULT_DECAL_RECT;
      const key = JSON.stringify([textures.albedo, textures.decal, rect, material.base_color]);
      maps.map = register("color", key, await cached(key, () => colourMap(material.base_color, albedo, decal, rect)));
      maps.tinted = true;
    }
    if (normal) maps.normal = register("normal", textures.normal!, normal);
    if (roughness || metallic) {
      const key = JSON.stringify(["mr", textures.roughness, textures.metallic]);
      maps.metalRough = register("mr", key, await cached(key, () => metalRough(roughness, metallic)));
    }
    library.materials.set(material.id, maps);
  };

  await Promise.all(doc.materials.filter((m) => m.textures).map(bind));
  const skyPath = doc.environment?.sky_asset;
  const sky = await source(skyPath);
  if (sky) {
    library.sky = { name: register("sky", skyPath!, sky), average: await average(sky) };
  }
  return library;
}
