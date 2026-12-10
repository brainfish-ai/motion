/**
 * Pyramid 3D cinematic look system: torch-lit ancient stone interiors.
 * 
 * Contract: applies materials, lighting, atmosphere and post FX to a scene
 * with named surface groups, leaving geometry untouched.
 * 
 * STREAM A provides the geometry and calls applyPyramidLook with:
 * - scene: base Scene object
 * - surfaceGroups: { limestone: string[], granite: string[], floor: string[], ceiling: string[], exterior: string[] }
 * - playerNode: node id to attach torch to
 * - quality: 'high' | 'low' (WebGL2/mobile tier)
 * 
 * Assets: CC0 PBR textures under examples/ts/pyramid-3d/assets/
 * See assets/LICENSES.md for sources and attributions.
 */
import type { Scene, Material, Node, Vec3, Color } from "@motion-sdk/scene";
import { key, track, wiggle } from "@motion-sdk/scene";
import { ACTIVE_MANIFEST, resolveTexturePath, type PyramidTextureManifest } from "./texture-manifest.ts";

export interface PyramidLookContext {
  scene: Scene;
  surfaceGroups: {
    limestone: string[];
    granite: string[];
    floor: string[];
    ceiling: string[];
    exterior: string[];
    /** Optional: core limestone areas */
    corelimestone?: string[];
    /** Optional: soot-darkened areas */
    soot?: string[];
  };
  playerNode: string;
  quality: "high" | "low";
  /** Optional: custom texture manifest (defaults to ACTIVE_MANIFEST) */
  textureManifest?: PyramidTextureManifest;
  /** Course-texture tiles across one exterior face `[u, v]`. */
  faceRepeat: [number, number];
  /** Sand strips around the footprint: material id and texture placement. */
  ground: Array<{ material: string; repeat: [number, number]; offset: [number, number] }>;
  /** Torches on stands at the entrance (flame positions). */
  entranceTorches: Vec3[];
  /** Wall sconces inside: flame position and the direction the flame faces. */
  sconces: Array<{ id: string; position: Vec3; yaw: number; intensity: number }>;
}

// Texture loading is now data-driven via texture-manifest.ts
// Swap ACTIVE_MANIFEST to switch between CC0 stand-ins and Nano Banana 3 assets

/**
 * Apply cinematic torch-lit look to the pyramid scene.
 */
export function applyPyramidLook(ctx: PyramidLookContext): Scene {
  const { scene, surfaceGroups, playerNode, quality, textureManifest } = ctx;
  const manifest = textureManifest || ACTIVE_MANIFEST;
  
  // Setup materials
  setupMaterials(scene, quality, manifest, ctx.faceRepeat, ctx.ground);
  
  // Apply materials to surface groups
  applySurfaceMaterials(scene, surfaceGroups);
  
  // Add torch (model, light, particles)
  addTorch(scene, playerNode, quality, manifest);
  addFixedFlames(scene, ctx.entranceTorches, ctx.sconces);
  
  // Setup atmosphere (fog, dust, sky)
  setupAtmosphere(scene, quality, manifest);
  
  // Post effects (bloom, tonemapping, vignette, grain)
  setupPostEffects(scene, quality);
  
  return scene;
}

function setupMaterials(
  scene: Scene,
  quality: "high" | "low",
  manifest: PyramidTextureManifest,
  faceRepeat: [number, number],
  ground: PyramidLookContext["ground"],
): void {
  const tier = quality === "high" ? "1k" : "512";
  
  // Initialize textures if not present
  if (!scene.textures) scene.textures = {};
  
  // Helper to load a texture set
  const loadTextureSet = (name: string, set: typeof manifest.materials.limestone) => {
    if (!scene.textures) scene.textures = {};
    scene.textures[`${name}_albedo`] = { src: resolveTexturePath(manifest, set.albedo, tier), size: 1024 };
    scene.textures[`${name}_normal`] = { src: resolveTexturePath(manifest, set.normal, tier), size: 1024 };
    scene.textures[`${name}_roughness`] = { src: resolveTexturePath(manifest, set.roughness, tier), size: 1024 };
  };
  
  // Load all material texture sets (textures now exist in public/demos/pyramid-3d-assets/)
  loadTextureSet("limestone", manifest.materials.limestone);
  loadTextureSet("granite", manifest.materials.granite);
  loadTextureSet("sand", manifest.materials.sand);
  if (manifest.materials.courses) loadTextureSet("courses", manifest.materials.courses);
  
  // Flame sprite
  scene.textures.torch_flame = { src: `${manifest.basePath}/${manifest.flame.sprite}`, size: 512 };
  
  // Create materials from loaded textures. Box faces map one whole texture
  // across each block face, so the block textures carry their own joints.
  const createMaterial = (name: string, baseColor: Color, normalScale: number, roughness: number, repeat?: [number, number], offset?: [number, number]): Material => {
    const uv = { ...(repeat ? { repeat } : {}), ...(offset ? { offset } : {}) };
    return {
      color: baseColor,
      map: { texture: `${name}_albedo`, ...uv },
      normal_map: { texture: `${name}_normal`, ...uv },
      normal_scale: normalScale,
      roughness,
      metallic_roughness_map: { texture: `${name}_roughness`, ...uv },
      metalness: 0,
    };
  };
  const courses = manifest.materials.courses ? "courses" : "limestone";
  // The limestone image holds four block faces (2x2); each variant shows one
  // across a whole block face.
  const quadrants: Array<[number, number]> = [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]];
  const blockVariants: Record<string, Material> = {};
  quadrants.forEach((offset, k) => {
    // Tura limestone lining the passages and the Grand Gallery
    blockVariants[`limestone_${k}`] = createMaterial("limestone", "#f4efe8" as Color, 1.6, 1.0, [0.5, 0.5], offset);
    // Floors: the same stone, worn darker by dust and feet
    blockVariants[`floor_${k}`] = createMaterial("limestone", "#d8cdbd" as Color, 1.3, 1.0, [0.5, 0.5], offset);
  });
  
  scene.materials = {
    ...scene.materials,
    ...blockVariants,
    // Exterior blocks (entrance, rubble): the first block face
    limestone: blockVariants.limestone_0,
    // Aswan red granite (Antechamber, King's Chamber, coffer), polished
    granite: createMaterial("granite", "#ffffff" as Color, 0.8, 1.0),
    // The exterior faces: weathered core courses tiled across each face
    pyramid_face: createMaterial(courses, "#ffffff" as Color, 1.0, 1.0, faceRepeat),
    // The open desert: sand ripples about 4 m per tile
    ...Object.fromEntries(ground.map((g) => [g.material, createMaterial("sand", "#8794a6" as Color, 0.7, 1.0, g.repeat, g.offset)])),
    star: { color: "#000000" as Color, emissive: "#dfe8ff" as Color, emissive_intensity: 6, unlit: true },
    star_warm: { color: "#000000" as Color, emissive: "#ffe2b8" as Color, emissive_intensity: 5, unlit: true },
    
    // Decal materials (alpha-masked overlays)
    ...(scene.textures && scene.textures.decal_soot ? {
      decal_soot: {
        map: { texture: "decal_soot" },
        alpha_map: { texture: "decal_soot" },
        alpha_cutoff: 0.1,
        unlit: false,
        double_sided: false,
        color: "#1a1612" as Color,
      } as Material,
    } : {}),
    
    ...(scene.textures && scene.textures.decal_crack ? {
      decal_crack: {
        map: { texture: "decal_crack" },
        alpha_map: { texture: "decal_crack" },
        alpha_cutoff: 0.1,
        unlit: false,
        double_sided: false,
        color: "#2a2420" as Color,
      } as Material,
    } : {}),
    
    ...(scene.textures && scene.textures.decal_chisel ? {
      decal_chisel: {
        map: { texture: "decal_chisel" },
        alpha_map: { texture: "decal_chisel" },
        alpha_cutoff: 0.1,
        unlit: false,
        double_sided: false,
        color: "#3a3430" as Color,
      } as Material,
    } : {}),
    
    // Torch materials
    torch_wood: {
      color: "#6b4a30",
      roughness: 0.95,
      metalness: 0,
    },
    
    // Pitch-soaked linen wrapping, charred, glowing only in its folds
    torch_wrap: {
      color: "#0b0705",
      roughness: 1.0,
      metalness: 0,
      emissive: "#ff5a10",
      emissive_intensity: 0.05,
    },
    
    torch_flame: {
      color: "#000000",
      roughness: 1,
      metalness: 0,
      emissive: "#ffffff",
      emissive_intensity: 6.0, // Increased for more visible flame brightness
      emissive_map: {
        texture: "torch_flame",
        flipbook: { columns: 2, rows: 2, fps: 12 }, // Faster flicker animation
      },
      blend: "add",
      double_sided: true,
    },
  };
}

function applySurfaceMaterials(scene: Scene, groups: PyramidLookContext["surfaceGroups"]): void {
  // DISABLED: Materials are already set at node creation time in index.ts
  // This second application was causing issues - nodes already have correct materials
  if (!scene.nodes) return;
  
  // Only apply decal materials (by node tag) - these aren't set at creation time
  if (!scene.materials) return;
  for (const [nodeId, node] of Object.entries(scene.nodes)) {
    if (!node.mesh) continue;
    const tags = (node as any).tags;
    if (!tags) continue;
    
    if (tags.includes("decal_soot") && scene.materials.decal_soot) {
      node.mesh.material = "decal_soot";
    } else if (tags.includes("decal_crack") && scene.materials.decal_crack) {
      node.mesh.material = "decal_crack";
    } else if (tags.includes("decal_chisel") && scene.materials.decal_chisel) {
      node.mesh.material = "decal_chisel";
    }
  }
}

const TORCH = {
  pool: 0.6,
  poolRange: 0.85,
  reach: 0.75,
  angle: 45,
  aim: [0, -1.1, -5] as Vec3,
};

function addTorch(scene: Scene, playerNode: string, quality: "high" | "low", manifest: PyramidTextureManifest): void {
  // Torch holder node (attached to player/camera)
  const torchPos: Vec3 = [0.3, -0.2, -0.4]; // Right-hand position in view
  
  scene.nodes = {
    ...scene.nodes,
    
    torch_holder: {
      parent: playerNode,
      transform: { position: torchPos, rotation: [-10, 15, -5] },
    },
    
    // Wooden shaft
    torch_shaft: {
      parent: "torch_holder",
      transform: { position: [0, -0.24, 0] },
      mesh: {
        geometry: { cylinder: { radius: 0.02, height: 0.45, segments: 10 } },
        material: "torch_wood",
      },
    },
    
    // Wrapped head
    torch_head: {
      parent: "torch_holder",
      transform: { position: [0, 0.03, 0] },
      mesh: {
        geometry: { cylinder: { radius: 0.03, height: 0.1, segments: 12 } },
        material: "torch_wrap",
      },
    },
    
    // Flame sprite (billboard)
    torch_flame: {
      parent: "torch_holder",
      transform: { position: [0, 0.1, 0] },
      mesh: {
        geometry: { plane: { size: [0.16, 0.22] } },
        material: "torch_flame",
        cast_shadows: false,
      },
    },
    
    // Light attachment point (flickers separately)
    torch_light_node: {
      parent: "torch_holder",
      transform: { position: [0, 0.12, 0] },
    },
    
    // Rising embers
    torch_embers: {
      parent: "torch_holder",
      transform: { position: [0, 0.14, 0] },
      particles: {
        preset: "embers",
        count: quality === "high" ? 20 : 8,
        size: 0.003,
        lifetime: 1.2,
        speed: 0.2,
        emitter: { sphere: { radius: 0.02 } },
        direction: [0, 1, 0] as Vec3,
        spread: 20,
        gravity: [0, 0.2, 0] as Vec3,
        colors: ["#ff8844" as Color],
        seed: 7,
      },
    },
  };
  
  // Torch light: Use spot light (not point) so it can cast shadows
  // Wide angle (100°) makes it behave like a point light but with shadow support
  if (!scene.lighting) scene.lighting = { rig: null, rig_intensity: 1.0, lights: {}, shadows: { softness: 1.0, strength: 1.0 } };
  
  scene.lighting.rig = null; // No default rig - torchlit night with real falloff
  scene.lighting.lights = {
    ...scene.lighting.lights,
    // Full moon low in the east-south-east: the east face takes it full on,
    // the north face only grazes it, so on the approach the entrance torches
    // are what light the stone. The only shadow caster, so the pyramid's own
    // faces keep it out of the passages.
    moon: {
      directional: {
        direction: [-0.85, -0.45, 0.27] as Vec3,
        color: "#a8bce0" as Color,
        intensity: 2.0,
        cast_shadows: true,
      },
    },
    // Hand torch: an open flame lights all around it, walls beside and
    // behind the eye included: a hot pool on the nearest stone.
    torch: {
      point: {
        parent: "torch_light_node",
        position: [0, 0, 0] as Vec3,
        color: "#ffd0a3" as Color,
        intensity: TORCH.pool,
        range: TORCH.poolRange,
      },
    },
    // The same flame seen from the floor ahead: a wide soft cone down the
    // passage, so the floor and what crawls on it stay lit for metres
    // while the walls right beside the eye (most of the frame) get none
    // of it.
    torch_reach: {
      spot: {
        parent: playerNode,
        position: [0.3, -0.1, -0.4] as Vec3,
        target: TORCH.aim,
        color: "#ffd0a3" as Color,
        intensity: TORCH.reach,
        angle: TORCH.angle,
        penumbra: 1,
      },
    },
    // Starlight and skyglow so unlit stone never reads as pure black
    ambient: {
      ambient: {
        color: "#6a6070" as Color,
        intensity: 0.1,
      },
    },
  };
  scene.lighting.shadows = {
    softness: quality === "high" ? 1.5 : 1.0,
    strength: 1.0,
    cascades: 3,
    distance: 220,
  };
  
  // Torch flicker animation with large position jitter for visible wall luminance variation ≥5
  // Position jitter: 15-30cm at 8-12 Hz (much larger amplitude to reach wall luminance target)
  const flickerPositions: Array<[number, Vec3]> = [
    [0.0, [0.0, 0.0, 0.0] as Vec3],
    [0.08, [-0.15, 0.20, -0.12] as Vec3],
    [0.16, [0.22, -0.10, 0.18] as Vec3],
    [0.24, [-0.18, 0.25, 0.08] as Vec3],
    [0.32, [0.12, 0.15, -0.20] as Vec3],
    [0.40, [-0.25, 0.18, 0.15] as Vec3],
    [0.48, [0.18, -0.08, 0.10] as Vec3],
    [0.56, [-0.10, 0.22, -0.15] as Vec3],
    [0.64, [0.25, 0.10, 0.20] as Vec3],
    [0.72, [-0.20, 0.28, -0.08] as Vec3],
    [0.80, [0.08, -0.12, 0.18] as Vec3],
    [0.88, [-0.22, 0.25, 0.12] as Vec3],
    [0.96, [0.0, 0.0, 0.0] as Vec3],
  ];
  
  const flickerTrack = track(
    "torch_light_node",
    "position",
    flickerPositions.map(([t, pos]) => key(t, pos))
  );
  
  // Flame scale variation (baked keyframes, no wiggle for lean player compatibility)
  const flameScaleKeys: Array<[number, Vec3]> = [
    [0.0, [1.0, 1.1, 1.0] as Vec3],
    [0.08, [1.2, 1.3, 1.1] as Vec3],
    [0.16, [0.9, 1.0, 0.9] as Vec3],
    [0.24, [1.1, 1.4, 1.2] as Vec3],
    [0.32, [1.0, 0.9, 1.0] as Vec3],
    [0.40, [1.3, 1.2, 1.1] as Vec3],
    [0.48, [0.8, 1.1, 0.9] as Vec3],
    [0.56, [1.1, 1.3, 1.0] as Vec3],
    [0.64, [1.0, 1.0, 1.1] as Vec3],
    [0.72, [1.2, 1.4, 1.2] as Vec3],
    [0.80, [0.9, 0.9, 0.8] as Vec3],
    [0.88, [1.1, 1.2, 1.0] as Vec3],
    [0.96, [1.0, 1.1, 1.0] as Vec3],
  ];
  
  const flameScaleTrack = track(
    "torch_flame",
    "scale",
    flameScaleKeys.map(([t, scale]) => key(t, scale))
  );
  
  // Flame emissive intensity flicker (irregular keyed values, 10-15 range for visible variation)
  const flameIntensityKeys: Array<[number, number]> = [
    [0.0, 12.0],
    [0.07, 15.0],
    [0.15, 10.0],
    [0.23, 14.0],
    [0.31, 11.0],
    [0.39, 15.0],
    [0.47, 13.0],
    [0.55, 10.0],
    [0.63, 14.0],
    [0.71, 12.0],
    [0.79, 15.0],
    [0.87, 11.0],
    [0.95, 13.0],
  ];
  
  const flameIntensityTrack = track(
    "torch_flame",
    "emissive_intensity",
    flameIntensityKeys.map(([t, intensity]) => key(t, intensity))
  );
  
  // Torch wrap (glow around flame) emissive intensity flicker
  const torchWrapIntensityKeys: Array<[number, number]> = [
    [0.0, 0.03],
    [0.07, 0.05],
    [0.15, 0.025],
    [0.23, 0.043],
    [0.31, 0.028],
    [0.39, 0.05],
    [0.47, 0.035],
    [0.55, 0.025],
    [0.63, 0.045],
    [0.71, 0.03],
    [0.79, 0.05],
    [0.87, 0.028],
    [0.95, 0.04],
  ];
  
  const torchWrapIntensityTrack = track(
    "torch_head",
    "emissive_intensity",
    torchWrapIntensityKeys.map(([t, intensity]) => key(t, intensity))
  );
  
  // Held low at the side during the establishing shot, raised on the approach.
  const torchRaise = track("torch_holder", "position", [
    key(0, [0.42, -0.85, -0.25] as Vec3),
    key(3.2, [0.42, -0.85, -0.25] as Vec3, "ease_in_out_sine"),
    key(4.6, torchPos, "ease_in_out_sine"),
  ]);

  if (!scene.timeline) scene.timeline = { duration: 100, tracks: {}, loop: "loop" };
  scene.timeline.tracks = {
    ...scene.timeline.tracks,
    torch_raise: torchRaise,
    torch_flicker: flickerTrack,
    flame_scale: flameScaleTrack,
    flame_intensity: flameIntensityTrack,
    torch_wrap_intensity: torchWrapIntensityTrack,
  };
}

/**
 * Torches on stands at the entrance and iron sconces in the passages: a
 * flickering flame card with embers and a warm point light each.
 */
function addFixedFlames(scene: Scene, entrance: Vec3[], sconces: Array<{ id: string; position: Vec3; yaw: number; intensity: number }>): void {
  const lights = scene.lighting!.lights!;
  // One light between the entrance torches: from the approach it lights
  // the doorway as both would, and leaves a light free for the passages.
  const mid = [0, 1, 2].map((k) => entrance.reduce((sum, p) => sum + p[k], 0) / entrance.length);
  lights.entrance_torches = {
    point: { position: [mid[0], mid[1] + 0.25, mid[2] + 0.2] as Vec3, color: "#ffab66" as Color, intensity: 3.0, range: 7 },
  };
  const tracks = scene.timeline!.tracks!;
  for (const s of sconces) {
    const [x, y, z] = s.position;
    scene.nodes![`${s.id}_bracket`] = {
      transform: { position: [x, y - 0.18, z], rotation: [0, s.yaw, 0] },
      mesh: { geometry: { cylinder: { radius: 0.06, height: 0.22, segments: 8 } }, material: "torch_wood" },
    };
    scene.nodes![`${s.id}_flame`] = {
      transform: { position: [x, y + 0.08, z], rotation: [0, s.yaw, 0] },
      mesh: { geometry: { plane: { size: [0.3, 0.42] } }, material: "torch_flame", cast_shadows: false },
    };
    lights[s.id] = {
      point: { position: [x + Math.sin(s.yaw * Math.PI / 180) * 0.25, y + 0.15, z + Math.cos(s.yaw * Math.PI / 180) * 0.25] as Vec3, color: "#ffc58f" as Color, intensity: s.intensity, range: 6 },
    };
    tracks[`${s.id}_flicker`] = track(`${s.id}_flame`, "scale", [
      key(0, [1, 1, 1] as Vec3),
      key(0.11, [1.15, 1.25, 1] as Vec3),
      key(0.23, [0.92, 0.95, 1] as Vec3),
      key(0.37, [1.1, 1.3, 1] as Vec3),
      key(0.5, [1, 1, 1] as Vec3),
    ]);
  }
}

function setupAtmosphere(scene: Scene, quality: "high" | "low", manifest: PyramidTextureManifest): void {
  // Clear desert night: deep blue overhead, a paler moonlit horizon
  scene.environment = {
    background: {
      sky: {
        zenith: "#030814" as Color,
        horizon: "#1a2a46" as Color,
        ground: "#0b0907" as Color,
        sun: null,
        clouds: null,
        haze: 0.12,
      },
    },
    // Image lighting has no occlusion, so any sky it uses also lights the
    // passages deep inside the pyramid. Light from a near-black sky and let
    // the moon and the flames do the work ("none" is a grey overcast fill).
    reflections: "sky",
    sky: {
      zenith: "#010204" as Color,
      horizon: "#020305" as Color,
      ground: "#010101" as Color,
      sun: null,
      clouds: null,
      haze: 0,
    },
    // Thin enough to keep the far side of the pyramid and the stars, thick
    // enough that the torches glow through it in the passages.
    fog: {
      color: "#0d1526" as Color,
      density: 0.0025,
      scatter: quality === "high" ? 0.6 : 0.45,
    },
  };
  
  // TODO: Add floating dust motes in torch light (need to place in world space,
  // not parented to player, so they appear stationary as player moves through them)
}

function setupPostEffects(scene: Scene, quality: "high" | "low"): void {
  scene.post = {
    bloom: quality === "high" ? 0.25 : 0.12,
    vignette: 0.45,
    grain: 0.04,
    msaa: quality === "high" ? 4 : 2,
    exposure: 0.78,
    // Filmic: deep shadows and a soft roll-off on the flames.
    tone_mapping: "aces",
    grade: {
      // Contrast is a power curve per channel around mid-grey: much above 1
      // it crushes dim torchlit stone and pushes it towards red-brown.
      contrast: 1.08,
      // Torchlight on pale stone reads as stone, not orange plaster.
      saturation: 0.8,
      temperature: 0,
      tint: 0,
      split: 0,
    },
  };
}

/**
 * Optional: Add wall brazier at a position (for STREAM A to place).
 */
export function addBrazier(scene: Scene, id: string, position: Vec3, quality: "high" | "low"): void {
  scene.nodes = {
    ...scene.nodes,
    
    [`${id}_light`]: {
      transform: { position: [position[0], position[1] + 0.5, position[2]] },
    },
    
    [`${id}_flame`]: {
      parent: `${id}_light`,
      transform: { position: [0, 0.2, 0] },
      mesh: {
        geometry: { plane: { size: [0.25, 0.25] } },
        material: "torch_flame",
        cast_shadows: false,
      },
    },
    
    [`${id}_particles`]: {
      parent: `${id}_light`,
      transform: { position: [0, 0.25, 0] },
      particles: {
        preset: "embers",
        count: quality === "high" ? 15 : 6,
        size: 0.004,
        lifetime: 1.5,
        speed: 0.15,
        emitter: { sphere: { radius: 0.03 } },
        direction: [0, 1, 0] as Vec3,
        spread: 25,
        gravity: [0, 0.15, 0] as Vec3,
        colors: ["#ff8844" as Color],
        seed: 23,
      },
    },
  };
  
  // Add brazier light (spot light for shadows)
  if (!scene.lighting) scene.lighting = { rig: null, rig_intensity: 1.0, lights: {}, shadows: { softness: 1.0, strength: 1.0 } };
  if (!scene.lighting.lights) scene.lighting.lights = {};
  scene.lighting.lights[id] = {
    spot: {
      parent: `${id}_light`,
      position: [0, 0, 0] as Vec3,
      target: [0, -1, 0] as Vec3, // Aimed downward
      color: "#ffaa66" as Color,
      intensity: 1.2,
      angle: 110, // Wide cone
      penumbra: 0.7,
      cast_shadows: false, // Don't cast shadows (main torch does)
    },
  };
  
  // Flicker track
  const flickerTrack = track(
    `${id}_light`,
    "position",
    [key(0, [position[0], position[1] + 0.5, position[2]])],
    {
      wiggle: wiggle([0.02, 0.03, 0.02], { frequency: 7, seed: 17 + id.length }),
    }
  );
  
  if (!scene.timeline) scene.timeline = { duration: 100, tracks: {}, loop: "loop" };
  scene.timeline.tracks = {
    ...scene.timeline.tracks,
    [`${id}_flicker`]: flickerTrack,
  };
}
