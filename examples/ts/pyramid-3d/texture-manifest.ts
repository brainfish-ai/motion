/**
 * Texture manifest for pyramid 3D look system.
 * Data-driven asset configuration for easy swapping.
 */

export interface TextureSet {
  /** Base name for the texture set */
  name: string;
  /** Albedo/color map */
  albedo: string;
  /** Normal map (OpenGL +Y green) */
  normal: string;
  /** Metallic/roughness packed (roughness in GREEN channel) */
  roughness: string;
  /** Ambient occlusion (packed in RED channel) */
  ao?: string;
}

export interface PyramidTextureManifest {
  /** Base path to assets */
  basePath: string;
  
  /** Material texture sets */
  materials: {
    limestone: TextureSet;
    granite: TextureSet;
    sand: TextureSet;
    /** Weathered running-bond courses for the exterior faces (optional) */
    courses?: TextureSet;
    /** Core limestone for specific areas (optional) */
    corelimestone?: TextureSet;
    /** Soot for darkened areas (optional) */
    soot?: TextureSet;
  };
  
  /** Decals (alpha-masked) */
  decals?: {
    soot?: string;
    crack?: string;
    chisel?: string;
  };
  
  /** Environment */
  environment?: {
    /** Night sky panorama (equirectangular) */
    nightSky?: string;
    /** Tileable star field */
    stars?: string;
  };
  
  /** Flame sprite */
  flame: {
    /** 2x2 flipbook sprite */
    sprite: string;
  };
}

/**
 * Procedural stone textures from gen-textures.py: one dressed block face per
 * texture for the box-built interiors, tiled courses for the exterior.
 */
export const DEFAULT_MANIFEST: PyramidTextureManifest = {
  basePath: "/showcase/pyramid-3d",
  
  materials: {
    limestone: {
      name: "limestone",
      albedo: "limestone_albedo_{tier}.jpg",
      normal: "limestone_normal_{tier}.jpg",
      roughness: "limestone_roughness_{tier}.jpg",
    },
    
    granite: {
      name: "granite",
      albedo: "granite_albedo_{tier}.jpg",
      normal: "granite_normal_{tier}.jpg",
      roughness: "granite_roughness_{tier}.jpg",
    },
    
    sand: {
      name: "sand",
      albedo: "sand_albedo_{tier}.jpg",
      normal: "sand_normal_{tier}.jpg",
      roughness: "sand_roughness_{tier}.jpg",
    },

    courses: {
      name: "courses",
      albedo: "courses_albedo_{tier}.jpg",
      normal: "courses_normal_{tier}.jpg",
      roughness: "courses_roughness_{tier}.jpg",
    },
  },
  
  flame: {
    sprite: "flame.jpg",
  },
};

/**
 * Nano Banana 3 generated asset manifest.
 * Real seamless PBR textures from generative model.
 */
export const NANO_BANANA_MANIFEST: PyramidTextureManifest = {
  basePath: "/demos/pyramid-3d-assets",
  
  materials: {
    // Tura limestone: main wall material (bland, needs tint variation)
    limestone: {
      name: "tura_limestone",
      albedo: "nb3/tex/{tier}/tura_limestone_albedo.jpg",
      normal: "nb3/tex/{tier}/tura_limestone_normal.png",
      roughness: "nb3/tex/{tier}/tura_limestone_roughness.jpg",
      ao: "nb3/tex/{tier}/tura_limestone_ao.jpg",
    },
    
    // Core limestone: rougher, darker variant
    corelimestone: {
      name: "core_limestone",
      albedo: "nb3/tex/{tier}/core_limestone_albedo.jpg",
      normal: "nb3/tex/{tier}/core_limestone_normal.png",
      roughness: "nb3/tex/{tier}/core_limestone_roughness.jpg",
      ao: "nb3/tex/{tier}/core_limestone_ao.jpg",
    },
    
    // Aswan granite: King's Chamber polished stone
    granite: {
      name: "aswan_granite",
      albedo: "nb3/tex/{tier}/aswan_granite_albedo.jpg",
      normal: "nb3/tex/{tier}/aswan_granite_normal.png",
      roughness: "nb3/tex/{tier}/aswan_granite_roughness.jpg",
      ao: "nb3/tex/{tier}/aswan_granite_ao.jpg",
    },
    
    // Sandy floor: compacted dusty floor
    sand: {
      name: "sandy_floor",
      albedo: "nb3/tex/{tier}/sandy_floor_albedo.jpg",
      normal: "nb3/tex/{tier}/sandy_floor_normal.png",
      roughness: "nb3/tex/{tier}/sandy_floor_roughness.jpg",
      ao: "nb3/tex/{tier}/sandy_floor_ao.jpg",
    },
    
    // Soot limestone: use sparingly (blotches repeat visibly)
    soot: {
      name: "soot_limestone",
      albedo: "nb3/tex/{tier}/soot_limestone_albedo.jpg",
      normal: "nb3/tex/{tier}/soot_limestone_normal.png",
      roughness: "nb3/tex/{tier}/soot_limestone_roughness.jpg",
      ao: "nb3/tex/{tier}/soot_limestone_ao.jpg",
    },
  },
  
  decals: {
    soot: "nb3/decals/decal_soot.png",
    crack: "nb3/decals/decal_cracks.png",
    chisel: "nb3/decals/decal_chisel.png",
  },
  
  environment: {
    nightSky: "nb3/sky/sky_pano_night.jpg",
    stars: "nb3/sky/stars_tile_1k.jpg",
  },
  
  flame: {
    sprite: "flame.jpg", // Keep CC0 procedural flame
  },
};

/**
 * Active manifest (switch between DEFAULT and NANO_BANANA).
 */
export const ACTIVE_MANIFEST = DEFAULT_MANIFEST;

/**
 * Resolve texture path with tier substitution.
 */
export function resolveTexturePath(
  manifest: PyramidTextureManifest,
  path: string,
  tier: "1k" | "512"
): string {
  const fullPath = `${manifest.basePath}/${path}`;
  return fullPath.replace("{tier}", tier);
}
