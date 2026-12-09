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
  setupMaterials(scene, quality, manifest);
  
  // Apply materials to surface groups
  applySurfaceMaterials(scene, surfaceGroups);
  
  // Add torch (model, light, particles)
  addTorch(scene, playerNode, quality, manifest);
  
  // Setup atmosphere (fog, dust, sky)
  setupAtmosphere(scene, quality, manifest);
  
  // Post effects (bloom, tonemapping, vignette, grain)
  setupPostEffects(scene, quality);
  
  return scene;
}

function setupMaterials(scene: Scene, quality: "high" | "low", manifest: PyramidTextureManifest): void {
  const tier = quality === "high" ? "1k" : "512";
  
  // Initialize textures if not present
  if (!scene.textures) scene.textures = {};
  
  // Helper to load a texture set
  const loadTextureSet = (name: string, set: typeof manifest.materials.limestone) => {
    if (!scene.textures) scene.textures = {};
    scene.textures[`${name}_albedo`] = { src: resolveTexturePath(manifest, set.albedo, tier) };
    scene.textures[`${name}_normal`] = { src: resolveTexturePath(manifest, set.normal, tier) };
    scene.textures[`${name}_roughness`] = { src: resolveTexturePath(manifest, set.roughness, tier) };
    if (set.ao) {
      scene.textures[`${name}_ao`] = { src: resolveTexturePath(manifest, set.ao, tier) };
    }
  };
  
  // Load all material texture sets
  loadTextureSet("limestone", manifest.materials.limestone);
  loadTextureSet("granite", manifest.materials.granite);
  loadTextureSet("sand", manifest.materials.sand);
  
  // Optional materials
  if (manifest.materials.corelimestone) {
    loadTextureSet("corelimestone", manifest.materials.corelimestone);
  }
  if (manifest.materials.soot) {
    loadTextureSet("soot", manifest.materials.soot);
  }
  
  // Flame sprite
  scene.textures.torch_flame = { src: `${manifest.basePath}/${manifest.flame.sprite}` };
  
  // Environment panorama (if provided)
  if (manifest.environment?.nightSky) {
    scene.textures.night_sky = { src: `${manifest.basePath}/${manifest.environment.nightSky}` };
  }
  
  // Decals (if provided)
  if (manifest.decals) {
    if (manifest.decals.soot) {
      scene.textures.decal_soot = { src: `${manifest.basePath}/${manifest.decals.soot}` };
    }
    if (manifest.decals.crack) {
      scene.textures.decal_crack = { src: `${manifest.basePath}/${manifest.decals.crack}` };
    }
    if (manifest.decals.chisel) {
      scene.textures.decal_chisel = { src: `${manifest.basePath}/${manifest.decals.chisel}` };
    }
  }
  
  // Create materials from loaded textures
  const createMaterial = (name: string, baseColor: Color, normalScale: number, roughness: number): Material => ({
    color: baseColor,
    map: { texture: `${name}_albedo` },
    normal_map: { texture: `${name}_normal` },
    normal_scale: normalScale,
    roughness,
    metallic_roughness_map: { texture: `${name}_roughness` },
    occlusion_map: (scene.textures && scene.textures[`${name}_ao`]) ? { texture: `${name}_ao` } : undefined,
    metalness: 0,
  });
  
  scene.materials = {
    ...scene.materials,
    
    // Tura limestone blocks (main wall material, boost normal strength)
    limestone: createMaterial("limestone", "#c8b89a" as Color, 1.2, 0.85),
    
    // Aswan granite (King's Chamber, polished)
    granite: createMaterial("granite", "#6b5248" as Color, 1.0, 0.65),
    
    // Sandy floor (compacted dust and grit)
    sand: createMaterial("sand", "#d4a874" as Color, 0.8, 0.9),
    
    // Core limestone (rougher, darker variant)
    ...(scene.textures && scene.textures.corelimestone_albedo ? {
      corelimestone: createMaterial("corelimestone", "#a39581" as Color, 1.3, 0.88),
    } : {}),
    
    // Soot limestone (use sparingly, blotches repeat)
    ...(scene.textures && scene.textures.soot_albedo ? {
      soot: createMaterial("soot", "#2a2420" as Color, 0.9, 0.95),
    } : {}),
    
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
      color: "#2a1810",
      roughness: 0.95,
      metalness: 0,
    },
    
    torch_wrap: {
      color: "#3d2a1a",
      roughness: 1.0,
      metalness: 0,
      emissive: "#ff6a20",
      emissive_intensity: 0.3,
    },
    
    torch_flame: {
      color: "#000000",
      roughness: 1,
      metalness: 0,
      emissive: "#ffffff",
      emissive_intensity: 4.0,
      emissive_map: {
        texture: "torch_flame",
        flipbook: { columns: 2, rows: 2, fps: 8 },
      },
      blend: "add",
      double_sided: true,
    },
  };
}

function applySurfaceMaterials(scene: Scene, groups: PyramidLookContext["surfaceGroups"]): void {
  if (!scene.nodes) return;
  
  // Helper to apply material to group
  const applyToGroup = (nodeIds: string[] | undefined, materialName: string) => {
    if (!nodeIds) return;
    for (const nodeId of nodeIds) {
      const node = scene.nodes![nodeId];
      if (node?.mesh) {
        node.mesh.material = materialName;
      }
    }
  };
  
  // Apply materials to all groups
  applyToGroup(groups.limestone, "limestone");
  applyToGroup(groups.granite, "granite");
  applyToGroup(groups.floor, "sand");
  applyToGroup(groups.ceiling, "limestone"); // Ceilings use limestone too
  applyToGroup(groups.exterior, "exterior"); // Exterior surfaces
  applyToGroup(groups.corelimestone, "corelimestone");
  applyToGroup(groups.soot, "soot");
  
  // Apply decal materials (by node tag)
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
      transform: { position: [0, -0.2, 0] },
      mesh: {
        geometry: { cylinder: { radius: 0.015, height: 0.35, segments: 8 } },
        material: "torch_wood",
      },
    },
    
    // Wrapped head
    torch_head: {
      parent: "torch_holder",
      transform: { position: [0, 0.03, 0] },
      mesh: {
        geometry: { cylinder: { radius: 0.025, height: 0.08, segments: 10 } },
        material: "torch_wrap",
      },
    },
    
    // Flame sprite (billboard)
    torch_flame: {
      parent: "torch_holder",
      transform: { position: [0, 0.1, 0] },
      mesh: {
        geometry: { plane: { size: [0.15, 0.15] } },
        material: "torch_flame",
        billboard: "spherical",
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
  
  scene.lighting.rig = null; // No default rig
  scene.lighting.lights = {
    ...scene.lighting.lights,
    torch: {
      spot: {
        parent: "torch_light_node",
        position: [0, 0, 0] as Vec3,
        target: [0, -0.3, -1] as Vec3, // Aimed slightly down and forward
        color: "#ff8833" as Color, // Warmer, more orange (concept frames)
        intensity: 2.4, // Higher intensity for stronger contrast
        angle: 85, // Wide cone (almost omnidirectional)
        penumbra: 0.6, // Soft edges
        cast_shadows: true,
      },
    },
    // Very dim ambient so deep shadows stay dark (concept frames show deep blacks)
    ambient: {
      ambient: {
        color: "#6b5d4f" as Color, // Warmer ambient for visible limestone
        intensity: 0.25, // Higher to see stone in torchlight
      },
    },
  };
  scene.lighting.shadows = {
    softness: quality === "high" ? 1.5 : 1.0, // Slightly sharper shadows (concept frames)
    strength: 0.95, // Stronger, darker shadows (concept frames show deep blacks)
  };
  
  // Torch flicker animation (position jitter + flame scale pulse)
  const flickerTrack = track(
    "torch_light_node",
    "position",
    [key(0, [0, 0, 0] as Vec3)],
    {
      wiggle: wiggle([0.03, 0.04, 0.03], { frequency: 8, seed: 11 }),
    }
  );
  
  const flameScaleTrack = track(
    "torch_flame",
    "scale",
    [key(0, [1, 1, 1] as Vec3)],
    {
      wiggle: wiggle([0.1, 0.15, 0.1], { frequency: 6, seed: 13 }),
    }
  );
  
  if (!scene.timeline) scene.timeline = { duration: 10, tracks: {} };
  scene.timeline.tracks = {
    ...scene.timeline.tracks,
    torch_flicker: flickerTrack,
    flame_scale: flameScaleTrack,
  };
}

function setupAtmosphere(scene: Scene, quality: "high" | "low", manifest: PyramidTextureManifest): void {
  // Dark starry night sky for exterior
  scene.environment = {
    background: {
      sky: {
        zenith: "#050a15" as Color,
        horizon: "#0d0f18" as Color,
        ground: "#000000" as Color,
        sun: null, // Night
        clouds: null,
        haze: 0.1,
      },
    },
    reflections: "night",
    // Dense atmospheric fog with strong light scatter (concept frames)
    fog: {
      color: "#0a0604" as Color, // Darker, warmer fog
      density: quality === "high" ? 0.15 : 0.18, // Much denser (concept frames show thick atmosphere)
      scatter: quality === "high" ? 0.85 : 0.5, // Strong torch glow through fog
    },
  };
  
  // TODO: Add floating dust motes in torch light (need to place in world space,
  // not parented to player, so they appear stationary as player moves through them)
}

function setupPostEffects(scene: Scene, quality: "high" | "low"): void {
  scene.post = {
    bloom: quality === "high" ? 0.45 : 0.25, // Much stronger bloom for bright torch flames
    vignette: 0.4, // Stronger darkening at edges (concept frames)
    grain: 0.06, // More pronounced film grain
    msaa: quality === "high" ? 4 : 2,
    exposure: 1.4, // Increase exposure so limestone is visible
    grade: {
      contrast: 1.35, // High contrast (deep blacks, bright highlights)
      saturation: 0.85, // More desaturation for aged stone
      temperature: 1.0, // Warmer (deep orange torch light)
      tint: 0,
      split: 0,
    },
    // Filmic tonemapping (should be default, but explicit)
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
        billboard: "spherical",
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
  
  if (!scene.timeline) scene.timeline = { duration: 10, tracks: {} };
  scene.timeline.tracks = {
    ...scene.timeline.tracks,
    [`${id}_flicker`]: flickerTrack,
  };
}
