import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { toGlb, toMesh, type GlbPart, type Mesh, type MeshOptions, type Poly } from "@motion-sdk/scene/model";
import { quantizePoly } from "./rng.ts";

/** Per-asset quantized .glb cap matching docs/research/cpp-styles-mesh-builder-plan.md. */
export const MAX_GLB_BYTES_PER_ASSET = 180 * 1024;
/** Unique triangle budget per scene across referenced .glb assets. */
export const MAX_TRIANGLES_PER_SCENE = 65_000;

export interface PartSpec {
  name: string;
  poly: Poly;
  /** Smooth crease angle in degrees (default 55; use 0 for crisp low-poly flat facets, 180 for fully smooth). */
  crease?: number;
}

export interface BakeResult {
  file: string;
  bytes: number;
  triangles: number;
  parts: number;
  changed: boolean;
}

export function meshTriangleCount(m: Mesh): number {
  return Math.floor(m.indices.length / 3);
}

/** Convert named Poly specs to GlbParts and encode deterministic quantized glTF 2.0 (.glb) bytes. */
export function buildGlbParts(specs: PartSpec[], quantize = true): {
  bytes: Uint8Array;
  triangles: number;
} {
  let triangles = 0;
  const parts: GlbPart[] = specs.map((s) => {
    const opts: MeshOptions = { crease: s.crease ?? 55, uv: "box" };
    // Quantize every input poly before toMesh so raw trig/deform coordinates
    // cannot flip symmetric quad diagonal tie-breaks across arm64 / x86_64 libm.
    const mesh = toMesh(quantizePoly(s.poly), opts);
    triangles += meshTriangleCount(mesh);
    return { name: s.name, mesh };
  });
  const bytes = toGlb(parts, { quantize });
  if (bytes.length > MAX_GLB_BYTES_PER_ASSET) {
    throw new Error(
      `baked .glb exceeds MAX_GLB_BYTES_PER_ASSET (${bytes.length} > ${MAX_GLB_BYTES_PER_ASSET} bytes)`,
    );
  }
  if (triangles > MAX_TRIANGLES_PER_SCENE) {
    throw new Error(
      `baked .glb exceeds MAX_TRIANGLES_PER_SCENE (${triangles} > ${MAX_TRIANGLES_PER_SCENE} tris)`,
    );
  }
  return { bytes, triangles };
}

/**
 * Write a deterministic `.glb` file to disk, or verify byte-for-byte match when `checkOnly` is true.
 */
export function writeOrCheckGlb(
  outPath: string,
  specs: PartSpec[],
  o: { checkOnly?: boolean; quantize?: boolean } = {},
): BakeResult {
  const { bytes, triangles } = buildGlbParts(specs, o.quantize ?? true);
  const existing = existsSync(outPath) ? readFileSync(outPath) : null;
  const same = existing !== null && existing.length === bytes.length && existing.every((b, i) => b === bytes[i]);

  if (o.checkOnly) {
    if (!same) {
      throw new Error(
        `${outPath} is out of date with its procedural generator (run \`npm run build:cpp-meshes\`)`,
      );
    }
    return { file: outPath, bytes: bytes.length, triangles, parts: specs.length, changed: false };
  }

  if (!same) {
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, bytes);
  }
  return { file: outPath, bytes: bytes.length, triangles, parts: specs.length, changed: !same };
}
