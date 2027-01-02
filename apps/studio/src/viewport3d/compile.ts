// Turns a scene document at one frame into the engine's scene description.

import type { Scene } from "@motion-sdk/scene";
import type { Easing, Geometry, LightProps, Material, SceneDocument, SceneObject, Shading, Track, Vec3 } from "../engine/types";
import { activeCamera, cameraPose, fittedFov, isShown, normalize, sub, worldPoint } from "./camera";
import { kelvinHex } from "./color";
import { engineGeometry } from "./geometry";
import { contactDiscs } from "./grounding";
import { isGame } from "../play/scripts";

/** Texture names bound to one material, after compositing. */
export interface MaterialMaps {
  map?: string;
  /** The colour map already holds the base colour. */
  tinted?: boolean;
  normal?: string;
  metalRough?: string;
}

export interface TextureLibrary {
  textures: Record<string, { src: string; size?: number }>;
  materials: Map<string, MaterialMaps>;
  /** Resolved markup for project-relative `.svg` asset paths. */
  svgs: Map<string, string>;
  sky: { name: string; average: string } | null;
  /** Asset paths that could not be read. */
  missing: string[];
}

export const emptyLibrary = (): TextureLibrary => ({
  textures: {},
  materials: new Map(),
  svgs: new Map(),
  sky: null,
  missing: [],
});

export interface CompileOptions {
  /** Width over height of the canvas being drawn. */
  aspect: number;
  /** Width over height of the exported picture, which the camera frames. */
  outputAspect?: number;
  shading?: Shading;
  /** `preview` drops the costly effects. */
  quality?: "preview" | "final";
  /** A free viewport camera in place of the scene's. */
  camera?: { position: Vec3; target: Vec3 } | null;
  library?: TextureLibrary;
  /** Compiling for the path tracer: keeps exact exposure, sky sun/haze, and drops flat ambient wash. */
  film?: boolean;
}

const DEFAULT_FLOOR: Geometry = { type: "cyclorama", width: 12, depth: 9, height: 6, radius: 1.6 };
const DEFAULT_BACKDROP = "#1c1d20";
const SKY_ID = "__sky";

/** Stops taken off the document's exposure, so studio whites keep their shape under AgX. */
const EXPOSURE_OFFSET = 0.5;
/** Flat fill, kept low so the key has something to be brighter than. */
const AMBIENT = { sky: 0.2, plain: 0.08 };
const CONTACT_TEXTURE = "__contact";
/** Dark at the middle and gone before the edge of the disc. */
const CONTACT_GRADIENT = "radial-gradient(#000000 0%, #000000 45%, #00000000 70%)";
/** The ranges the engine accepts; a hand-edited project must not stop the whole scene drawing. */
const MATERIAL_LIMITS = {
  roughness: [0, 1],
  metalness: [0, 1],
  clearcoat: [0, 1],
  clearcoat_roughness: [0, 1],
  transmission: [0, 1],
  ior: [1, 3],
  opacity: [0, 1],
  normal_scale: [0, 10],
} as const;

const within = (key: keyof typeof MATERIAL_LIMITS, value: number) => {
  const [low, high] = MATERIAL_LIMITS[key];
  return Math.min(high, Math.max(low, value));
};

/** The geometry to draw: declared, or derived for sample parts that only carry a size. */
export function geometryOf(object: SceneObject): Geometry | null {
  if (object.geometry) return object.geometry;
  if (object.light || object.camera) return null;
  if (object.kind === "floor") return DEFAULT_FLOOR;
  if (object.kind === "mesh" && object.size_mm) {
    const { diameter, height, rectangular } = object.size_mm;
    return rectangular
      ? { type: "box", size: [diameter / 1000, height / 1000, diameter / 1000] }
      : { type: "cylinder", radius: diameter / 2000, height: height / 1000 };
  }
  return null;
}

/** Whether the document is drawn by the live viewport rather than a sample picture. */
export const usesLiveViewport = (doc: SceneDocument) =>
  doc.render_asset === null || doc.objects.some((o) => o.geometry || o.svg || o.text);

const ENGINE_SCALAR_PROPS = new Set(["trim_start", "trim_end", "morph", "bend"]);

/** Whether the document relies on the engine's own timeline clock (shots, text animations, SVG parts or trim/morph/bend). */
export const hasEngineAnimation = (doc: SceneDocument) =>
  (doc.shots?.length ?? 0) > 0 ||
  doc.objects.some((o) => o.text?.animate_in || o.text?.dynamic) ||
  doc.timeline.tracks.some((t) => t.object.includes("#") || ENGINE_SCALAR_PROPS.has(t.property));

function mapEasing(easing: string | undefined): unknown {
  switch (easing) {
    case undefined:
    case "ease_in_out":
      return "ease_in_out_cubic";
    case "linear":
      return "linear";
    case "ease_in":
      return "ease_in_cubic";
    case "ease_out":
      return "ease_out_cubic";
    case "hold":
      return { steps: 1 };
    default:
      return easing;
  }
}

function safeTrackId(raw: string, used: Set<string>): string {
  const base = raw.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 58) || "track";
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}_${n++}`;
  used.add(id);
  return id;
}

/** Converts document tracks that the WASM engine evaluates into the 0.8.0 `timeline.tracks` map. */
export function compileEngineTracks(doc: SceneDocument): Record<string, Record<string, unknown>> {
  const fps = Math.max(1, doc.timeline.fps || 24);
  const out: Record<string, Record<string, unknown>> = {};
  const used = new Set<string>();
  const vecGroups = new Map<string, { target: string; prop: "position" | "rotation" | "scale"; tracks: { axis: 0 | 1 | 2 | "all"; track: Track }[] }>();

  for (const track of doc.timeline.tracks) {
    const isPart = track.object.includes("#");
    if (ENGINE_SCALAR_PROPS.has(track.property) || (isPart && track.property === "opacity")) {
      if (!track.keys.length) continue;
      out[safeTrackId(track.id, used)] = {
        target: track.object,
        property: track.property,
        keyframes: track.keys.map((k) => ({
          t: Number((k.frame / fps).toFixed(4)),
          value: k.value,
          ...(k.easing ? { easing: mapEasing(k.easing) } : {}),
        })),
      };
      continue;
    }
    if (!isPart) continue;
    let prop: "position" | "rotation" | "scale" | null = null;
    let axis: 0 | 1 | 2 | "all" = 0;
    if (track.property.startsWith("pos.")) {
      prop = "position";
      axis = track.property.endsWith("x") ? 0 : track.property.endsWith("y") ? 1 : 2;
    } else if (track.property.startsWith("rot.") || track.property === "rotation.z") {
      prop = "rotation";
      axis = track.property.endsWith("x") ? 0 : track.property.endsWith("y") ? 1 : 2;
    } else if (track.property === "scale") {
      prop = "scale";
      axis = "all";
    } else if (track.property.startsWith("scale.")) {
      prop = "scale";
      axis = track.property.endsWith("x") ? 0 : track.property.endsWith("y") ? 1 : 2;
    }
    if (!prop) continue;
    const key = `${track.object}:${prop}`;
    const group = vecGroups.get(key) ?? { target: track.object, prop, tracks: [] };
    group.tracks.push({ axis, track });
    vecGroups.set(key, group);
  }

  for (const [key, group] of vecGroups) {
    const frames = [...new Set(group.tracks.flatMap((g) => g.track.keys.map((k) => k.frame)))].sort((a, b) => a - b);
    if (!frames.length) continue;
    const base: Vec3 = group.prop === "scale" ? [1, 1, 1] : [0, 0, 0];
    const easeT = (t: number, easing: Easing | undefined) => {
      switch (easing) {
        case "linear":
          return t;
        case "hold":
          return 0;
        case "ease_in":
          return t * t * t;
        case "ease_out":
          return 1 - (1 - t) ** 3;
        case "ease_in_out":
        default:
          return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      }
    };
    const sample = (keys: Track["keys"], frame: number): number => {
      if (frame <= keys[0].frame) return keys[0].value;
      for (let i = 1; i < keys.length; i++) {
        if (frame < keys[i].frame) {
          const raw = (frame - keys[i - 1].frame) / (keys[i].frame - keys[i - 1].frame);
          const t = easeT(raw, keys[i - 1].easing);
          return keys[i - 1].value + (keys[i].value - keys[i - 1].value) * t;
        }
      }
      return keys[keys.length - 1].value;
    };
    const keyframes = frames.map((frame) => {
      const value: Vec3 = [...base];
      let easing: Easing | undefined;
      for (const { axis, track } of group.tracks) {
        if (!track.keys.length) continue;
        const v = sample(track.keys, frame);
        if (axis === "all") value[0] = value[1] = value[2] = v;
        else value[axis] = v;
        const exact = track.keys.find((k) => Math.abs(k.frame - frame) < 1e-3);
        if (exact?.easing && !easing) easing = exact.easing;
      }
      return {
        t: Number((frame / fps).toFixed(4)),
        value,
        ...(easing ? { easing: mapEasing(easing) } : {}),
      };
    });
    out[safeTrackId(key, used)] = { target: group.target, property: group.prop, keyframes };
  }
  return out;
}

export const backdropColor = (doc: SceneDocument) => {
  const floor = doc.objects.find((o) => o.kind === "floor");
  return (
    doc.environment?.cyclorama_color ??
    doc.materials.find((m) => m.id === floor?.material)?.base_color ??
    DEFAULT_BACKDROP
  );
};

function compileMaterial(material: Material, maps: MaterialMaps | undefined, open: boolean) {
  const out: Record<string, unknown> = {
    color: maps?.tinted ? "#ffffff" : material.base_color,
    roughness: within("roughness", material.roughness),
    metalness: within("metalness", material.metallic),
  };
  for (const key of ["clearcoat", "clearcoat_roughness", "transmission", "ior", "opacity"] as const) {
    if (material[key] != null) out[key] = within(key, material[key]);
  }
  if (material.emissive && (material.emissive_intensity ?? 1) > 0) {
    out.emissive = material.emissive;
    out.emissive_intensity = material.emissive_intensity ?? 1;
  }
  if (material.unlit) out.unlit = true;
  if (material.preset) out.preset = material.preset;
  if (material.film) out.film = material.film;
  if (open) out.double_sided = true;
  if (maps?.map) out.map = { texture: maps.map };
  if (maps?.normal) {
    out.normal_map = { texture: maps.normal };
    if (material.normal_scale != null) out.normal_scale = within("normal_scale", material.normal_scale);
  }
  if (maps?.metalRough) out.metallic_roughness_map = { texture: maps.metalRough };
  return out;
}

/** Spot intensity that lands like `effective` on a target `distance` away. */
const falloff = (effective: number, distance: number) => Number((effective * (1 + 0.08 * distance * distance)).toFixed(4));

function compileLight(props: LightProps, position: Vec3, castShadows: boolean) {
  const color = props.color ?? kelvinHex(props.kelvin);
  const target = props.target ?? [0, 0, 0];
  const distance = Math.hypot(...sub(target, position));
  switch (props.kind ?? "area") {
    case "directional":
      return {
        directional: { color, intensity: props.intensity * 2.5, direction: normalize(sub(target, position)), cast_shadows: castShadows },
      };
    case "point":
      return { point: { color, intensity: falloff(props.intensity * 4, distance), position } };
    case "spot":
      return {
        spot: {
          color,
          intensity: falloff(props.intensity * 7, distance),
          position,
          target,
          angle: props.angle ?? 30,
          penumbra: 0.7,
          cast_shadows: castShadows,
        },
      };
    case "area":
      return {
        spot: {
          color,
          intensity: falloff(props.intensity * 6, distance),
          position,
          target,
          angle: props.angle ?? 55,
          penumbra: 1,
          cast_shadows: castShadows,
        },
      };
  }
}

export function compileScene(doc: SceneDocument, options: CompileOptions): Scene {
  const shading = options.shading ?? doc.render.shading;
  const quality = options.quality ?? "final";
  const clay = shading === "solid";
  const library = options.library ?? emptyLibrary();
  const nodes: Record<string, Record<string, unknown>> = {};
  const materials: Record<string, Record<string, unknown>> = {};
  const lights: Record<string, unknown> = {};
  const usedTextures = new Set<string>();
  const drawable = doc.objects.filter((o) => !o.light && !o.camera);
  const ids = new Set(drawable.map((o) => o.id));

  for (const object of drawable) {
    const node: Record<string, unknown> = {};
    const t = object.transform;
    const shape = geometryOf(object);
    node.transform = {
      position: t.position,
      rotation: t.rotation,
      // A sample floor's size lives in its scale, which the cyclorama already covers.
      scale: !object.geometry && object.kind === "floor" ? [1, 1, 1] : t.scale,
    };
    if (object.parent && ids.has(object.parent)) node.parent = object.parent;
    if (!isShown(doc, object)) node.visible = false;
    if (object.layer !== undefined) node.layer = object.layer;
    if (object.clip) node.clip = object.clip;
    if (object.opacity !== undefined) node.opacity = object.opacity;
    if (object.color) node.color = object.color;
    if (object.with && Object.keys(object.with).length) node.with = object.with;
    if (object.svg) {
      const trimmed = object.svg.src.trim();
      const markup = trimmed.startsWith("<") ? trimmed : library.svgs.get(trimmed);
      if (markup) {
        const svgOut: Record<string, unknown> = { ...object.svg, src: markup };
        if (object.svg.material && !clay) {
          const mat = doc.materials.find((m) => m.id === object.svg!.material);
          if (mat) {
            const maps = library.materials.get(mat.id);
            const name = `m_${mat.id}`;
            materials[name] = compileMaterial(mat, maps, true);
            for (const texture of [maps?.map, maps?.normal, maps?.metalRough]) if (texture) usedTextures.add(texture);
            svgOut.material = name;
          }
        }
        node.svg = svgOut;
      }
    }
    if (object.text) {
      const textOut: Record<string, unknown> = { ...object.text };
      if (object.text.dynamic && "counter" in object.text.dynamic && object.text.dynamic.counter.easing) {
        textOut.dynamic = {
          counter: {
            ...object.text.dynamic.counter,
            easing: mapEasing(object.text.dynamic.counter.easing),
          },
        };
      }
      if (object.text.material && !clay) {
        const mat = doc.materials.find((m) => m.id === object.text!.material);
        if (mat) {
          const maps = library.materials.get(mat.id);
          const name = `m_${mat.id}`;
          materials[name] = compileMaterial(mat, maps, true);
          for (const texture of [maps?.map, maps?.normal, maps?.metalRough]) if (texture) usedTextures.add(texture);
          textOut.material = name;
        }
      } else if (object.material && !clay) {
        const mat = doc.materials.find((m) => m.id === object.material);
        if (mat) {
          const maps = library.materials.get(mat.id);
          const name = `m_${mat.id}`;
          materials[name] = compileMaterial(mat, maps, true);
          for (const texture of [maps?.map, maps?.normal, maps?.metalRough]) if (texture) usedTextures.add(texture);
          textOut.material = name;
        }
      }
      node.text = textOut;
    }
    if (shape && !object.svg && !object.text) {
      const built = engineGeometry(shape, doc.template === "game");
      const material = doc.materials.find((m) => m.id === object.material);
      let name = "m_default";
      if (!clay && material) {
        const maps = library.materials.get(material.id);
        name = built.open ? `m_${material.id}__open` : `m_${material.id}`;
        materials[name] = compileMaterial(material, maps, built.open);
        // Grazing reflections of the studio map show as creases across a wide backdrop.
        if (shape.type === "cyclorama") materials[name].specular = 0.04;
        for (const texture of [maps?.map, maps?.normal, maps?.metalRough]) if (texture) usedTextures.add(texture);
      } else {
        name = built.open ? "m_default__open" : "m_default";
        materials[name] = { color: "#a4a6ab", roughness: 0.62, metalness: 0, ...(built.open && { double_sided: true }) };
      }
      node.mesh = {
        geometry: built.geometry,
        material: name,
        ...((shape.type === "cyclorama" || object.cast_shadows === false) && { cast_shadows: false }),
        ...(object.instances?.length && { instances: { list: object.instances } }),
      };
      if (object.kind === "floor" && doc.environment?.cyclorama_color && !clay) {
        node.color = doc.environment.cyclorama_color;
      }
    }
    nodes[object.id] = node;
  }

  const shown = doc.objects.filter((o) => o.light && isShown(doc, o) && o.light.intensity > 0);
  // The engine draws one shadow map, and gives it to whichever casting light's id sorts
  // first. Only the key may ask, or a rim or fill light would silently take its shadow.
  const casters = shown.filter((o) => o.light!.kind !== "point");
  const key = casters.find((o) => o.id === "softbox_key") ?? casters[0];
  for (const object of shown) {
    lights[object.id] = compileLight(object.light!, worldPoint(doc, object), object === key);
  }
  const environment = doc.environment;
  const intensity = environment?.intensity ?? 1;
  const backdrop = backdropColor(doc);
  const sky = !clay && environment?.sky_asset ? library.sky : null;
  const ambientIntensity = options.film ? 0 : (sky ? AMBIENT.sky : AMBIENT.plain) * intensity;
  lights.__ambient = { ambient: { color: sky ? sky.average : "#e8edff", intensity: ambientIntensity } };
  if (sky) {
    usedTextures.add(sky.name);
    materials.__sky = {
      color: "#ffffff",
      unlit: true,
      double_sided: true,
      map: { texture: sky.name },
    };
    nodes[SKY_ID] = {
      transform: { rotation: [0, environment!.rotation, 0] },
      mesh: { geometry: { sphere: { radius: 40, segments: 96 } }, material: "__sky", cast_shadows: false, receive_shadows: false },
    };
  }

  const pose = cameraPose(doc);
  const view = options.camera ?? pose;
  const outputAspect = options.outputAspect ?? 16 / 9;
  const ortho = pose.projection === "orthographic" && !options.camera;
  const camera: Record<string, unknown> = {
    position: view.position,
    target: view.target,
    near: activeCamera(doc)?.camera?.near ?? 0.02,
    far: activeCamera(doc)?.camera?.far ?? 200,
  };
  if (ortho) {
    camera.projection = "orthographic";
    camera.ortho_height = pose.orthoHeight ?? 4.5;
  } else {
    camera.fov = Number(fittedFov(pose.focalMm, options.aspect, outputAspect).toFixed(4));
  }

  const effects = shading === "path_trace" && quality === "final";
  const exposureOffset = options.film ? 0 : EXPOSURE_OFFSET;
  const post: Record<string, unknown> = {
    tone_mapping: doc.post.tonemap === "agx" ? "agx" : "neutral",
    exposure: Number((doc.post.exposure_ev - exposureOffset).toFixed(3)),
    bloom: 0,
    vignette: clay ? 0 : 0.14,
    msaa: quality === "final" ? 4 : 1,
  };
  if (effects) {
    post.bloom = 0.1;
    post.bloom_threshold = 1.6;
    post.grade = { contrast: 1.05, saturation: 1.05 };
    const ao = doc.post.ao_enabled ? (doc.post.ao ?? 0) : 0;
    if (ao > 0) {
      post.ao = { strength: Math.min(2, ao * 2), radius: 0.2, contact_shadows: Math.min(1, ao), contact_length: 0.2 };
    }
    if (pose.aperture <= 5.6 && !options.camera && !ortho) {
      const distance = Math.max(0.05, Math.hypot(...sub(view.position, view.target)));
      post.dof = { aperture: pose.aperture, distance: Number(distance.toFixed(4)), max_blur: 0.012 };
    }
  }

  const textures: Record<string, { src: string; size?: number }> = Object.fromEntries(
    [...usedTextures].filter((n) => library.textures[n]).map((n) => [n, library.textures[n]]),
  );
  // Part of the ambient occlusion setting: it grounds what the engine's own pass cannot see.
  const discs = post.ao ? contactDiscs(doc) : [];
  if (discs.length) {
    textures[CONTACT_TEXTURE] = { src: CONTACT_GRADIENT, size: 256 };
    materials.__contact = {
      color: "#000000",
      unlit: true,
      opacity: Math.min(0.85, doc.post.ao! * 1.3),
      map: { texture: CONTACT_TEXTURE },
    };
    const sheet = engineGeometry({ type: "plane", size: [1, 1] }).geometry;
    for (const disc of discs) {
      nodes[`__contact_${disc.id}`] = {
        transform: { position: disc.position, scale: [disc.diameter, 1, disc.diameter] },
        mesh: { geometry: sheet, material: "__contact", cast_shadows: false, receive_shadows: false },
      };
    }
  }
  const engineTracks = compileEngineTracks(doc);
  const duration =
    hasEngineAnimation(doc) || Object.keys(engineTracks).length
      ? Math.max(0.05, doc.timeline.frames / Math.max(1, doc.timeline.fps || 24))
      : 1;
  const timeline: Record<string, unknown> = {
    duration,
    autoplay: false,
    ...(Object.keys(engineTracks).length ? { tracks: engineTracks } : {}),
  };
  const skyColors = clay ? undefined : environment?.sky;
  const haze = clay ? undefined : environment?.haze;
  const skySpec = skyColors
    ? {
        zenith: skyColors.zenith,
        horizon: skyColors.horizon,
        ground: skyColors.ground,
        sun: options.film ? (skyColors.sun ?? null) : null,
        clouds: null,
        haze: options.film ? (skyColors.haze ?? (haze ? Math.min(1, haze.density * 80) : 0)) : 0,
      }
    : null;
  const compiled: Record<string, unknown> = {
    textures,
    materials,
    nodes,
    camera,
    environment: {
      background: skySpec ? { sky: skySpec } : { solid: clay ? "#2c2e33" : backdrop },
      reflections: environment?.reflections ?? (skySpec ? "sky" : "studio"),
      ...(haze && haze.density > 0 && { fog: { color: haze.color, density: haze.density } }),
      ...(options.film && environment?.puffs?.length && { puffs: environment.puffs }),
      ...(options.film && environment?.underwater?.enabled && { underwater: environment.underwater }),
    },
    lighting: { lights, shadows: { softness: 1.25, strength: 1 } },
    post,
    timeline,
  };
  // A game frames itself; its shots are only the trailer cut in Film.
  if (doc.shots?.length && !options.camera && !isGame(doc)) {
    compiled.shots = doc.shots.map((shot) =>
      shot.easing ? { ...shot, easing: mapEasing(shot.easing) } : shot,
    );
  }
  return compiled as unknown as Scene;
}
