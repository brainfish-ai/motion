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

export interface PyramidLookContext {
  scene: Scene;
  surfaceGroups: {
    limestone: string[];
    granite: string[];
    floor: string[];
    ceiling: string[];
    exterior: string[];
  };
  playerNode: string;
  quality: "high" | "low";
}

// Asset paths - textures served from examples/ts/pyramid-3d/assets/
// Update this path based on how the docs app serves demo assets
const ASSETS = "/examples/pyramid-3d/assets";

/**
 * Apply cinematic torch-lit look to the pyramid scene.
 */
export function applyPyramidLook(ctx: PyramidLookContext): Scene {
  const { scene, surfaceGroups, playerNode, quality } = ctx;
  
  // Setup materials
  setupMaterials(scene, quality);
  
  // Apply materials to surface groups
  applySurfaceMaterials(scene, surfaceGroups);
  
  // Add torch (model, light, particles)
  addTorch(scene, playerNode, quality);
  
  // Setup atmosphere (fog, dust, sky)
  setupAtmosphere(scene, quality);
  
  // Post effects (bloom, tonemapping, vignette, grain)
  setupPostEffects(scene, quality);
  
  return scene;
}

function setupMaterials(scene: Scene, quality: "high" | "low"): void {
  const tier = quality === "high" ? "1k" : "512";
  
  // Real CC0 PBR textures from ambientCG
  scene.textures = {
    ...scene.textures,
    // Weathered limestone (Rock035)
    limestone_albedo: { src: `${ASSETS}/limestone/limestone_albedo_${tier}.jpg` },
    limestone_normal: { src: `${ASSETS}/limestone/limestone_normal_${tier}.jpg` },
    limestone_roughness: { src: `${ASSETS}/limestone/limestone_roughness_${tier}.jpg` },
    limestone_ao: { src: `${ASSETS}/limestone/limestone_ao_${tier}.jpg` },
    
    // Rough granite (Rock020)
    granite_albedo: { src: `${ASSETS}/granite/granite_albedo_${tier}.jpg` },
    granite_normal: { src: `${ASSETS}/granite/granite_normal_${tier}.jpg` },
    granite_roughness: { src: `${ASSETS}/granite/granite_roughness_${tier}.jpg` },
    granite_ao: { src: `${ASSETS}/granite/granite_ao_${tier}.jpg` },
    
    // Desert sand (Ground054)
    sand_albedo: { src: `${ASSETS}/sand/sand_albedo_${tier}.jpg` },
    sand_normal: { src: `${ASSETS}/sand/sand_normal_${tier}.jpg` },
    sand_roughness: { src: `${ASSETS}/sand/sand_roughness_${tier}.jpg` },
    
    // Procedural flame sprite (2x2 flipbook)
    torch_flame: { src: `${ASSETS}/flame.jpg` },
  };
  
  scene.materials = {
    ...scene.materials,
    
    // Weathered limestone blocks (UVs from geometry)
    limestone: {
      color: "#c8b89a",
      map: { texture: "limestone_albedo" },
      normal_map: { texture: "limestone_normal" },
      normal_scale: 0.8,
      roughness: 0.85,
      metallic_roughness_map: { texture: "limestone_roughness" },
      occlusion_map: { texture: "limestone_ao" },
      metalness: 0,
    },
    
    // Rough granite (King's Chamber)
    granite: {
      color: "#6b5248",
      map: { texture: "granite_albedo" },
      normal_map: { texture: "granite_normal" },
      normal_scale: 1.0,
      roughness: 0.7,
      metallic_roughness_map: { texture: "granite_roughness" },
      occlusion_map: { texture: "granite_ao" },
      metalness: 0,
    },
    
    // Sandy floor
    sand: {
      color: "#d4a874",
      map: { texture: "sand_albedo" },
      normal_map: { texture: "sand_normal" },
      normal_scale: 0.5,
      roughness: 0.9,
      metallic_roughness_map: { texture: "sand_roughness" },
      metalness: 0,
    },
    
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
  
  // Apply materials to tagged groups
  for (const nodeId of groups.limestone) {
    const node = scene.nodes[nodeId];
    if (node?.mesh) {
      node.mesh.material = "limestone";
    }
  }
  
  for (const nodeId of groups.granite) {
    const node = scene.nodes[nodeId];
    if (node?.mesh) {
      node.mesh.material = "granite";
    }
  }
  
  for (const nodeId of groups.floor) {
    const node = scene.nodes[nodeId];
    if (node?.mesh) {
      // Floors use sand material
      node.mesh.material = "sand";
    }
  }
}

function addTorch(scene: Scene, playerNode: string, quality: "high" | "low"): void {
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
        color: "#ffb366" as Color,
        intensity: 1.8, // Slightly higher to compensate for directionality
        angle: 100, // Wide cone (almost omnidirectional)
        penumbra: 0.6, // Soft edges
        cast_shadows: true,
      },
    },
    // Very dim ambient so deep corners aren't pure black
    ambient: {
      ambient: {
        color: "#1a1410" as Color,
        intensity: 0.08, // Slightly brighter to fill shadows
      },
    },
  };
  scene.lighting.shadows = {
    softness: quality === "high" ? 2.0 : 1.0, // Softer shadows for torch
    strength: 0.85, // Slightly lighter shadows (torch is diffuse)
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

function setupAtmosphere(scene: Scene, quality: "high" | "low"): void {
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
    // Distance fog with light scatter
    fog: {
      color: "#0a0806" as Color, // Warm dark mist
      density: quality === "high" ? 0.08 : 0.12, // Denser on low (hides LOD)
      scatter: quality === "high" ? 0.6 : 0.3, // Torch glow through fog
    },
  };
  
  // TODO: Add floating dust motes in torch light (need to place in world space,
  // not parented to player, so they appear stationary as player moves through them)
}

function setupPostEffects(scene: Scene, quality: "high" | "low"): void {
  scene.post = {
    bloom: quality === "high" ? 0.15 : 0.08, // Torch and embers bloom
    vignette: 0.3, // Subtle darkening at edges
    grain: 0.04, // Film-like texture
    msaa: quality === "high" ? 4 : 2,
    grade: {
      contrast: 1.25, // Deeper shadows, brighter highlights
      saturation: 0.9, // Slightly desaturated for ancient feel
      temperature: 10, // Warm (torch-lit)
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
