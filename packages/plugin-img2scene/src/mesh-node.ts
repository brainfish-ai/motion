/**
 * Mesh mode, Node side: run an image-to-3D backend on a reference image and
 * split the GLB's base colour texture out for Motion.
 *
 * The backend is configurable and nothing is bundled or downloaded here:
 *
 * - `command`: a program run as `command <input.png> <out.glb>` (default
 *   `$MOTION_IMG2MESH_CMD`), e.g. a script that runs TRELLIS on a GPU box
 *   or a hosted Space and writes the GLB.
 * - `endpoint`: an HTTP URL (default `$MOTION_IMG2MESH_URL`). The image is
 *   POSTed as the body (`content-type: image/png`), the response body is
 *   the GLB. `$MOTION_IMG2MESH_TOKEN` is sent as a bearer token if set.
 *
 * ```ts
 * import { imageToMesh } from "@motion-sdk/plugin-img2scene/node";
 * const { glb, texture } = await imageToMesh("fox.png", "out/fox.glb");
 * ```
 */
import { execFile } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, extname } from "node:path";

export interface ImageToMeshOptions {
  /** Program run as `command <input> <out.glb>` (default `$MOTION_IMG2MESH_CMD`). Split on spaces; extra args allowed. */
  command?: string;
  /** HTTP endpoint taking the image as the POST body and returning a GLB (default `$MOTION_IMG2MESH_URL`). */
  endpoint?: string;
  /** Bearer token for `endpoint` (default `$MOTION_IMG2MESH_TOKEN`). */
  token?: string;
  /** Give up after this many ms (default 15 min: GPU queues are slow). */
  timeoutMs?: number;
  /** Also write the base colour texture next to the GLB (default true). */
  extractTexture?: boolean;
}

export interface ImageToMeshResult {
  glb: string;
  /** The split-out base colour image, or null if the GLB has none. */
  texture: string | null;
  bytes: number;
  ms: number;
  backend: "command" | "endpoint";
}

/** Run the configured image-to-3D backend on `image`, write `out` (a .glb) and its base colour texture. */
export async function imageToMesh(image: string, out: string, o: ImageToMeshOptions = {}): Promise<ImageToMeshResult> {
  const command = o.command ?? process.env.MOTION_IMG2MESH_CMD;
  const endpoint = o.endpoint ?? process.env.MOTION_IMG2MESH_URL;
  const timeout = o.timeoutMs ?? 15 * 60_000;
  const t0 = Date.now();
  await mkdir(dirname(out), { recursive: true });
  let backend: ImageToMeshResult["backend"];
  if (command) {
    backend = "command";
    const [bin, ...args] = command.trim().split(/\s+/);
    await new Promise<void>((resolve, reject) => {
      execFile(bin, [...args, image, out], { timeout, maxBuffer: 16 << 20 }, (error, _out, err) => {
        if (error) reject(new Error(`image-to-3D command failed: ${err.trim().split("\n").slice(-3).join(" ") || error.message}`));
        else resolve();
      });
    });
  } else if (endpoint) {
    backend = "endpoint";
    const token = o.token ?? process.env.MOTION_IMG2MESH_TOKEN;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": extname(image).toLowerCase() === ".jpg" || extname(image).toLowerCase() === ".jpeg" ? "image/jpeg" : "image/png", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: await readFile(image),
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new Error(`image-to-3D endpoint returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
    await writeFile(out, new Uint8Array(await res.arrayBuffer()));
  } else {
    throw new Error("no image-to-3D backend: pass { command } or { endpoint }, or set MOTION_IMG2MESH_CMD or MOTION_IMG2MESH_URL");
  }
  const glb = await readFile(out);
  parseGlb(glb); // fail early on a non-GLB response
  const texture = o.extractTexture === false ? null : await extractBaseColor(out);
  return { glb: out, texture, bytes: glb.byteLength, ms: Date.now() - t0, backend };
}

export interface GlbInfo {
  json: GltfJson;
  bin: Uint8Array | null;
}

interface GltfJson {
  asset?: { generator?: string };
  meshes?: { name?: string; primitives: { material?: number }[] }[];
  materials?: { name?: string; pbrMetallicRoughness?: { baseColorTexture?: { index: number }; metallicFactor?: number; roughnessFactor?: number } }[];
  textures?: { source?: number }[];
  images?: { bufferView?: number; mimeType?: string; uri?: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[];
}

/** Read a binary glTF's JSON and BIN chunks. Throws on anything that isn't a GLB 2.0. */
export function parseGlb(bytes: Uint8Array): GlbInfo {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB (bad magic)");
  if (dv.getUint32(4, true) !== 2) throw new Error(`GLB version ${dv.getUint32(4, true)}, expected 2`);
  let off = 12;
  let json: GltfJson | null = null;
  let bin: Uint8Array | null = null;
  while (off + 8 <= bytes.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const body = bytes.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)) as GltfJson;
    else if (type === 0x004e4942) bin = body;
    off += 8 + len;
  }
  if (!json) throw new Error("GLB has no JSON chunk");
  return { json, bin };
}

/**
 * Write the first material's base colour image next to the GLB as
 * `<name>.basecolor.png|jpg` and return its path, or null when there is none.
 * Motion reads textures through scene `textures`, not from the glTF.
 */
export async function extractBaseColor(glbPath: string, outPath?: string): Promise<string | null> {
  const { json, bin } = parseGlb(await readFile(glbPath));
  const mat = json.materials?.find((m) => m.pbrMetallicRoughness?.baseColorTexture);
  const tex = mat ? json.textures?.[mat.pbrMetallicRoughness!.baseColorTexture!.index] : undefined;
  const img = tex?.source !== undefined ? json.images?.[tex.source] : undefined;
  if (!img || img.bufferView === undefined || !bin) return null;
  const view = json.bufferViews![img.bufferView];
  const data = bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
  const ext = img.mimeType === "image/jpeg" ? "jpg" : "png";
  const path = outPath ?? glbPath.replace(/\.glb$/i, "") + `.basecolor.${ext}`;
  await writeFile(path, data);
  return path;
}
