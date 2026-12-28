// Film export: the same frames as the raster exporter, path traced by the desktop core.

import type { Scene } from "@motion-sdk/scene";
import type { SceneDocument, Vec3 } from "../engine/types";
import type { FilmBackend, FilmFrame, FilmSettings } from "../transport/types";
import { add, normalize, scale, sub } from "./camera";
import { compileScene, type TextureLibrary } from "./compile";
import type { OpenFrames } from "./export";
import { prepareTextures } from "./textures";
import { evaluate } from "./timeline";

export const FILM_PRESETS = [
  { label: "Preview", samples: 32, bounces: 4 },
  { label: "Production", samples: 128, bounces: 8 },
  { label: "Film", samples: 512, bounces: 12 },
];

/** Narrow enough that a perspective camera stands in for an orthographic one. */
const FLAT_FOV = 4;

export function defaultFilmSettings(doc: SceneDocument): FilmSettings {
  const { samples, bounces } = FILM_PRESETS[1];
  return {
    samples,
    bounces,
    denoiser: "auto",
    device: "auto",
    aperture: 0,
    focusDistance: null,
    fogDensity: null,
    exposure: 0,
    toneMapping: doc.post.tonemap === "agx" ? "agx" : "neutral",
    grade: true,
  };
}

/** What the document holds that Film draws differently from the viewport. */
export function filmOmissions(doc: SceneDocument): string[] {
  return [
    doc.objects.some((o) => o.text) && "text",
    doc.materials.some((m) => m.textures) && "image textures",
    !!doc.environment?.sky_asset && "the sky image",
  ].filter((part): part is string => !!part);
}

/** One frame as the path tracer should see it, with the exposure the document asks for. */
export function filmScene(doc: SceneDocument, frame: number, aspect: number, library: TextureLibrary) {
  const compiled = compileScene(evaluate(doc, frame), {
    aspect,
    outputAspect: aspect,
    quality: "final",
    library: { ...library, materials: new Map() },
    film: true,
  }) as unknown as {
    nodes: Record<string, { text?: unknown; mesh?: { material?: string } }>;
    materials: Record<string, unknown>;
    textures: Record<string, unknown>;
    camera: { position: Vec3; target: Vec3; far: number; fov?: number; projection?: string; ortho_height?: number };
    post?: { exposure?: number };
  };

  // A decal sheet is all texture: untextured it would be a solid slab.
  const decals = new Set(
    doc.materials.filter((m) => m.unlit && m.textures).flatMap((m) => [`m_${m.id}`, `m_${m.id}__open`]),
  );
  for (const [id, node] of Object.entries(compiled.nodes)) {
    delete node.text;
    if (id === "__sky" || id.startsWith("__contact_")) delete compiled.nodes[id];
    else if (node.mesh?.material && decals.has(node.mesh.material)) delete node.mesh;
  }
  delete compiled.materials.__sky;
  delete compiled.materials.__contact;
  compiled.textures = {};

  const camera = compiled.camera;
  if (camera.projection === "orthographic") {
    const distance = camera.ortho_height! / 2 / Math.tan((FLAT_FOV * Math.PI) / 360);
    camera.position = add(camera.target, scale(normalize(sub(camera.position, camera.target)), distance));
    camera.far = Math.max(camera.far, distance * 2);
    camera.fov = FLAT_FOV;
    delete camera.projection;
    delete camera.ortho_height;
  }

  const exposure = compiled.post?.exposure ?? 0;
  delete compiled.post;
  return { scene: compiled as unknown as Scene, exposure };
}

/**
 * Frames from the path tracer, for the still and video exporters. `settings.exposure` is an
 * offset from the document's own. Aborting `signal` rejects the pending frame at once.
 */
export function filmFrames(
  backend: FilmBackend,
  settings: FilmSettings,
  signal: AbortSignal,
  onSample: (done: number, total: number) => void,
  onFrame: (frame: FilmFrame) => void,
): OpenFrames {
  return async (doc, load, size, job) => {
    const library = await prepareTextures(doc, load);
    const cancelled = () => new Error("Export cancelled");
    let failed = false;
    let abort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      abort = () => {
        void backend.cancel(job);
        reject(cancelled());
      };
    });
    aborted.catch(() => {});
    signal.addEventListener("abort", abort, { once: true });

    return {
      async render(frame) {
        if (signal.aborted) throw cancelled();
        const { scene, exposure } = filmScene(doc, frame, size.width / size.height, library);
        const request = {
          job,
          scene: JSON.stringify(scene),
          time: frame / Math.max(1, doc.timeline.fps || 24),
          width: size.width,
          height: size.height,
          settings: { ...settings, exposure: exposure + settings.exposure },
        };
        try {
          const result = await Promise.race([backend.render(request, onSample), aborted]);
          onFrame(result);
          return result.image;
        } catch (error) {
          failed = true;
          throw error;
        }
      },
      missing: library.missing,
      errors: [],
      adapter: "path tracer",
      dispose() {
        signal.removeEventListener("abort", abort);
        // Stops any render still running and drops the frames staged for a video.
        if (failed || signal.aborted) void backend.cancel(job);
      },
    };
  };
}
