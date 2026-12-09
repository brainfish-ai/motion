/**
 * Visual look for the pyramid: materials, lighting, particles, effects.
 * This stub will be replaced by STREAM B on branch feat/pyramid-3d-look.
 * 
 * Contract: expose `applyPyramidLook(ctx)` where ctx provides:
 * - scene/engine handles
 * - material groups: limestone, granite, floor, ceiling, exterior
 * - camera/player node to attach torch to
 * - quality: 'high' | 'low' (WebGPU vs WebGL2/mobile)
 */

export interface PyramidLookContext {
  /** Material group names that need PBR treatment */
  materialGroups: {
    limestone: string;
    granite: string;
    floor: string;
    ceiling: string;
    exterior: string;
  };
  /** Player/camera node ID to attach torch/particles to */
  playerNode: string;
  /** Quality tier */
  quality: "high" | "low";
  /** Scene reference for patching */
  scene: any;
}

/** Apply the pyramid visual look (stub version) */
export function applyPyramidLook(ctx: PyramidLookContext): void {
  // STUB: Basic placeholder materials
  // STREAM B will replace this with:
  // - CC0 PBR textures for limestone/granite
  // - Modelled torch with fire particles
  // - Point light flicker + shadows
  // - Dust motes, fog
  // - Bloom/tonemapping
  
  // For now, just basic colors so the geometry shows up
  ctx.scene.materials = {
    ...ctx.scene.materials,
    [ctx.materialGroups.limestone]: {
      color: "#d4c5a9",
      roughness: 0.85,
      metalness: 0,
    },
    [ctx.materialGroups.granite]: {
      color: "#8b6f5c",
      roughness: 0.6,
      metalness: 0,
    },
    [ctx.materialGroups.floor]: {
      color: "#c4b5a0",
      roughness: 0.9,
      metalness: 0,
    },
    [ctx.materialGroups.ceiling]: {
      color: "#d0c1a5",
      roughness: 0.85,
      metalness: 0,
    },
    [ctx.materialGroups.exterior]: {
      color: "#2a2520",
      roughness: 1,
      metalness: 0,
    },
  };
  
  // Basic point light attached to player
  if (!ctx.scene.lighting) ctx.scene.lighting = { rig: null, lights: {} };
  ctx.scene.lighting.lights = {
    ...ctx.scene.lighting.lights,
    torch: {
      point: {
        parent: ctx.playerNode,
        position: [0, 0.1, -0.3],
        color: "#ffc58a",
        intensity: 2.0,
        range: 8,
      },
    },
  };
}
