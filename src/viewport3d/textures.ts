// Loads bound project images and composites them into the maps the engine takes.

import { isProceduralTexture } from "../engine/scene";
import type { Material, SceneDocument } from "../engine/types";
import { emptyLibrary, type MaterialMaps, type TextureLibrary } from "./compile";
import { hex } from "./color";

/** A project asset as a data URL, or `null` when it cannot be read. */
export type AssetLoader = (path: string) => Promise<string | null>;

export type Rect = [number, number, number, number];
interface Size {
  width: number;
  height: number;
}

/**
 * The square edges the engine stores images at. Images that ask for 1024 stay there; all the
 * larger ones are stored at the largest edge any of them asks for. Past 1024 the engine also
 * samples them anisotropically, which keeps a label sharp as it turns away.
 */
const EDGES = [1024, 2048, 4096];

/** A label wraps the whole way round, in the body's lower middle. */
export const DEFAULT_DECAL_RECT: Rect = [0, 0.38, 1, 0.82];

/** The smallest stored edge that keeps every given length, up to the engine's limit of 4096. */
export const textureEdge = (...pixels: number[]) => EDGES.find((edge) => Math.max(...pixels) <= edge) ?? EDGES[EDGES.length - 1];

/**
 * Where a decal goes on its material's composite. `rect` is `[u0, v0, u1, v1]` in the
 * surface's UVs, u to the right and v from the top. The composite is sized to keep the decal's
 * own pixels, not to look like the surface: a label band is far wider than it is tall, and
 * its UVs stretch the region back out.
 */
export function decalPlacement(decal: Size, [u0, v0, u1, v1]: Rect, under?: Size) {
  const width = textureEdge(decal.width / (u1 - u0), under?.width ?? 0);
  const height = textureEdge(decal.height / (v1 - v0), under?.height ?? 0);
  return { width, height, x: u0 * width, y: v0 * height, w: (u1 - u0) * width, h: (v1 - v0) * height };
}

interface Composite {
  src: string;
  size: number;
}

const composites = new Map<string, Promise<Composite>>();

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

async function bitmap(url: string): Promise<ImageBitmap> {
  const blob = await (await fetch(url)).blob();
  return createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
}

function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

function cached(key: string, make: () => Promise<Composite>): Promise<Composite> {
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
async function colourMap(base: string, albedo: string | null, decal: string | null, rect: Rect): Promise<Composite> {
  const [under, label] = await Promise.all([albedo ? bitmap(albedo) : null, decal ? bitmap(decal) : null]);
  const placed = label && decalPlacement(label, rect, under ?? undefined);
  const width = placed?.width ?? textureEdge(under?.width ?? 0);
  const height = placed?.height ?? textureEdge(under?.height ?? 0);
  const { canvas, ctx } = surface(width, height);
  if (under) ctx.drawImage(under, 0, 0, width, height);
  else {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
  }
  if (under && base.toLowerCase() !== "#ffffff") {
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
  }
  if (label && placed) ctx.drawImage(label, placed.x, placed.y, placed.w, placed.h);
  return { src: canvas.toDataURL("image/png"), size: Math.max(width, height) };
}

/** glTF packing: green multiplies roughness and blue multiplies metalness. */
async function metalRough(roughness: string | null, metallic: string | null): Promise<Composite> {
  const [roughImage, metalImage] = await Promise.all([
    roughness ? bitmap(roughness) : null,
    metallic ? bitmap(metallic) : null,
  ]);
  const width = textureEdge(roughImage?.width ?? 0, metalImage?.width ?? 0);
  const height = textureEdge(roughImage?.height ?? 0, metalImage?.height ?? 0);
  const read = (image: ImageBitmap | null) => {
    const { ctx } = surface(width, height);
    if (!image) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    } else ctx.drawImage(image, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };
  const [rough, metal] = [read(roughImage), read(metalImage)];
  const { canvas, ctx } = surface(width, height);
  const out = ctx.createImageData(width, height);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 255;
    out.data[i + 1] = rough[i];
    out.data[i + 2] = metal[i];
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return { src: canvas.toDataURL("image/png"), size: Math.max(width, height) };
}

/** An image used as it is, stored at an edge that keeps its pixels. */
async function plain(src: string): Promise<Composite> {
  const { width, height } = await bitmap(src);
  return { src, size: textureEdge(width, height) };
}

async function average(url: string): Promise<string> {
  const { ctx } = surface(16, 8);
  ctx.drawImage(await bitmap(url), 0, 0, 16, 8);
  const data = ctx.getImageData(0, 0, 16, 8).data;
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
  return hex(sum[0] / 128, sum[1] / 128, sum[2] / 128);
}

function decodeSvgDataUrl(url: string): string | null {
  const comma = url.indexOf(",");
  if (comma < 0) return null;
  const header = url.slice(0, comma);
  const body = url.slice(comma + 1);
  if (header.includes(";base64")) {
    const bin = atob(body.replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  try {
    return decodeURIComponent(body);
  } catch {
    return body;
  }
}

/** Every asset path and value the textures depend on, so unrelated edits don't reload them. */
export function textureKey(doc: SceneDocument): string {
  const svgPaths = doc.objects
    .map((o) => o.svg?.src.trim())
    .filter((s): s is string => !!s && !s.startsWith("<"));
  return JSON.stringify([
    doc.materials.map((m) => (m.textures ? [m.id, m.textures, m.decal_rect, m.textures.albedo || m.textures.decal ? m.base_color : ""] : 0)),
    doc.environment?.sky_asset ?? null,
    svgPaths,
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
  const register = (kind: string, key: string, { src, size }: Composite) => {
    const name = `${kind}_${hash(key)}`;
    library.textures[name] = { src, size };
    return name;
  };

  const bind = async (material: Material) => {
    const textures = material.textures!;
    const maps: MaterialMaps = {};
    const proceduralAlbedo = textures.albedo && isProceduralTexture(textures.albedo) ? textures.albedo.trim() : null;
    const [albedo, decal, normal, roughness, metallic] = await Promise.all([
      proceduralAlbedo ? Promise.resolve(null) : source(textures.albedo),
      source(textures.decal),
      source(textures.normal),
      source(textures.roughness),
      source(textures.metallic),
    ]);
    if (proceduralAlbedo && !decal) {
      const name = `proc_${hash(proceduralAlbedo)}`;
      library.textures[name] = { src: proceduralAlbedo, size: 512 };
      maps.map = name;
      maps.tinted = true;
    } else if (albedo || decal) {
      const rect = material.decal_rect ?? DEFAULT_DECAL_RECT;
      const key = JSON.stringify([textures.albedo, textures.decal, rect, material.base_color]);
      maps.map = register("color", key, await cached(key, () => colourMap(material.base_color, albedo, decal, rect)));
      maps.tinted = true;
    }
    if (normal) maps.normal = register("normal", textures.normal!, await plain(normal));
    if (roughness || metallic) {
      const key = JSON.stringify(["mr", textures.roughness, textures.metallic]);
      maps.metalRough = register("mr", key, await cached(key, () => metalRough(roughness, metallic)));
    }
    library.materials.set(material.id, maps);
  };

  const svgPaths = [...new Set(doc.objects.map((o) => o.svg?.src.trim()).filter((s): s is string => !!s && !s.startsWith("<")))];
  const loadSvgs = Promise.all(
    svgPaths.map(async (path) => {
      const url = await source(path);
      if (!url) return;
      const markup = url.trim().startsWith("<") ? url : decodeSvgDataUrl(url);
      if (markup && markup.includes("<svg") && markup.includes("</svg>")) {
        library.svgs.set(path, markup);
      } else {
        library.missing.push(path);
      }
    }),
  );

  await Promise.all([...doc.materials.filter((m) => m.textures).map(bind), loadSvgs]);
  const skyPath = doc.environment?.sky_asset;
  const sky = await source(skyPath);
  if (sky) {
    library.sky = { name: register("sky", skyPath!, await plain(sky)), average: await average(sky) };
  }
  return library;
}
