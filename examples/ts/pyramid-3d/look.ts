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
    scene.textures[`${name}_albedo`] = { src: resolveTexturePath(manifest, set.albedo, tier), size: 1024 };
    scene.textures[`${name}_normal`] = { src: resolveTexturePath(manifest, set.normal, tier), size: 1024 };
    scene.textures[`${name}_roughness`] = { src: resolveTexturePath(manifest, set.roughness, tier), size: 1024 };
  };
  
  // Load all material texture sets (textures now exist in public/demos/pyramid-3d-assets/)
  loadTextureSet("limestone", manifest.materials.limestone);
  loadTextureSet("granite", manifest.materials.granite);
  loadTextureSet("sand", manifest.materials.sand);
  
  // Flame sprite
  scene.textures.torch_flame = { src: `${manifest.basePath}/${manifest.flame.sprite}`, size: 512 };
  
  // Create materials from loaded textures
  const createMaterial = (name: string, baseColor: Color, normalScale: number, roughness: number): Material => ({
    color: baseColor,
    map: { texture: `${name}_albedo` },
    normal_map: { texture: `${name}_normal` },
    normal_scale: normalScale,
    roughness,
    metallic_roughness_map: { texture: `${name}_roughness` },
    metalness: 0,
  });
  
  scene.materials = {
    ...scene.materials,
    
    // Tura limestone blocks (main wall material, boost normal strength and contrast)
    limestone: createMaterial("limestone", "#c8b89a" as Color, 2.0, 0.85),
    
    // Aswan granite (King's Chamber, polished)
    granite: createMaterial("granite", "#6b5248" as Color, 1.0, 0.65),
    
    // Sandy floor (compacted dust and grit)
    sand: createMaterial("sand", "#d4a874" as Color, 0.8, 0.9),
    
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
      emissive_intensity: 0.6, // Increased for more visible torch glow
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
        target: [0, -0.3, -1] as Vec3,
        color: "#ffaa66" as Color,
        intensity: 20.0, // Massively increased for target luminance 40-110
        angle: 89,
        penumbra: 0.5,
        cast_shadows: true,
      },
    },
    // Entrance/exterior lights (t2.5 was 19, need 40+)
    entrance_1: {
      point: {
        position: [0, 4, -2] as Vec3,
        color: "#ffc877" as Color,
        intensity: 25.0,
        range: 20,
      },
    },
    entrance_2: {
      point: {
        position: [0, 4, -6] as Vec3,
        color: "#ffc877" as Color,
        intensity: 25.0,
        range: 20,
      },
    },
    entrance_3: {
      point: {
        position: [0, 4, -10] as Vec3,
        color: "#ffc877" as Color,
        intensity: 20.0,
        range: 18,
      },
    },
    entrance_fill: {
      ambient: {
        color: "#a08870" as Color,
        intensity: 1.5,
      },
    },
    // Grand Gallery lights (t50 was 13.6, need 40+) - many bright torches
    gallery_1: {
      point: {
        position: [-1.5, 5, -32] as Vec3,
        color: "#ff9944" as Color,
        intensity: 30.0,
        range: 20,
      },
    },
    gallery_2: {
      point: {
        position: [1.5, 5, -37] as Vec3,
        color: "#ff9944" as Color,
        intensity: 30.0,
        range: 20,
      },
    },
    gallery_3: {
      point: {
        position: [-1.5, 5, -42] as Vec3,
        color: "#ff9944" as Color,
        intensity: 30.0,
        range: 20,
      },
    },
    gallery_4: {
      point: {
        position: [1.5, 5, -47] as Vec3,
        color: "#ff9944" as Color,
        intensity: 30.0,
        range: 20,
      },
    },
    gallery_5: {
      point: {
        position: [-1.5, 5, -52] as Vec3,
        color: "#ff9944" as Color,
        intensity: 30.0,
        range: 20,
      },
    },
    gallery_6: {
      point: {
        position: [1.5, 5, -57] as Vec3,
        color: "#ff9944" as Color,
        intensity: 30.0,
        range: 20,
      },
    },
    // Antechamber lights (t65 was 15.6, need 40+)
    antechamber_1: {
      point: {
        position: [-1, 3.5, -59] as Vec3,
        color: "#ffa855" as Color,
        intensity: 35.0,
        range: 10,
      },
    },
    antechamber_2: {
      point: {
        position: [1, 3.5, -59] as Vec3,
        color: "#ffa855" as Color,
        intensity: 35.0,
        range: 10,
      },
    },
    antechamber_3: {
      point: {
        position: [0, 3.8, -60] as Vec3,
        color: "#ffa855" as Color,
        intensity: 35.0,
        range: 10,
      },
    },
    antechamber_4: {
      point: {
        position: [0, 3.5, -61] as Vec3,
        color: "#ffa855" as Color,
        intensity: 35.0,
        range: 10,
      },
    },
    // King's Chamber lights (t80 was 15.6, need 40+) - very warm distinct golden accent
    chamber_center: {
      point: {
        position: [0, 5.5, -66] as Vec3,
        color: "#ffd9aa" as Color, // Very warm golden accent, distinct from antechamber
        intensity: 50.0, // Much higher for visibility
        range: 25,
      },
    },
    chamber_sarcophagus: {
      point: {
        position: [-2, 2.5, -66] as Vec3, // Light on sarcophagus
        color: "#ffe0bb" as Color, // Very warm, highly distinct accent
        intensity: 45.0,
        range: 12,
      },
    },
    chamber_wall_1: {
      point: {
        position: [-4.5, 4.5, -63] as Vec3,
        color: "#ffd9aa" as Color,
        intensity: 30.0,
        range: 15,
      },
    },
    chamber_wall_2: {
      point: {
        position: [4.5, 4.5, -63] as Vec3,
        color: "#ffd9aa" as Color,
        intensity: 30.0,
        range: 15,
      },
    },
    chamber_wall_3: {
      point: {
        position: [-4.5, 4.5, -69] as Vec3,
        color: "#ffd9aa" as Color,
        intensity: 30.0,
        range: 15,
      },
    },
    chamber_wall_4: {
      point: {
        position: [4.5, 4.5, -69] as Vec3,
        color: "#ffd9aa" as Color,
        intensity: 30.0,
        range: 15,
      },
    },
    ambient: {
      ambient: {
        color: "#6a4a2a" as Color,
        intensity: 2.0, // Much higher for base visibility everywhere
      },
    },
  };
  scene.lighting.shadows = {
    softness: quality === "high" ? 1.5 : 1.0, // Slightly sharper shadows (concept frames)
    strength: 0.95, // Stronger, darker shadows (concept frames show deep blacks)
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
  
  if (!scene.timeline) scene.timeline = { duration: 10, tracks: {} };
  scene.timeline.tracks = {
    ...scene.timeline.tracks,
    torch_flicker: flickerTrack,
    flame_scale: flameScaleTrack,
    flame_intensity: flameIntensityTrack,
  };
}

function setupAtmosphere(scene: Scene, quality: "high" | "low", manifest: PyramidTextureManifest): void {
  // Dusk sky: torchlit pyramid, not daytime
  scene.environment = {
    background: {
      sky: {
        zenith: "#1a1828" as Color, // Deep dusk blue
        horizon: "#382a24" as Color, // Warm dusk glow
        ground: "#0a0806" as Color, // Dark desert night
        sun: { elevation: -5, azimuth: 280 }, // Just set, faint glow on horizon
        clouds: null,
        haze: 0.15,
      },
    },
    // reflections: "night" causes per-face red/green tint (renderer bug)
    // Using "none" to avoid the tint
    reflections: "none",
    // Dense atmospheric fog with strong torch light scatter
    fog: {
      color: "#1a1410" as Color, // Dark warm fog
      density: quality === "high" ? 0.12 : 0.15,
      scatter: quality === "high" ? 0.85 : 0.6, // Strong torch glow through fog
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
    exposure: 1.2, // Retuned for target luminance 40-110 at all stages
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
