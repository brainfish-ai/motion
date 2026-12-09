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
  };
  
  /** Flame sprite */
  flame: {
    /** 2x2 flipbook sprite */
    sprite: string;
  };
}

/**
 * Current texture manifest (CC0 stand-ins from ambientCG).
 * Will be replaced with Nano Banana 3 generated assets.
 */
export const DEFAULT_MANIFEST: PyramidTextureManifest = {
  basePath: "/examples/pyramid-3d/assets",
  
  materials: {
    limestone: {
      name: "limestone",
      albedo: "limestone/limestone_albedo_{tier}.jpg",
      normal: "limestone/limestone_normal_{tier}.jpg",
      roughness: "limestone/limestone_roughness_{tier}.jpg",
      ao: "limestone/limestone_ao_{tier}.jpg",
    },
    
    granite: {
      name: "granite",
      albedo: "granite/granite_albedo_{tier}.jpg",
      normal: "granite/granite_normal_{tier}.jpg",
      roughness: "granite/granite_roughness_{tier}.jpg",
      ao: "granite/granite_ao_{tier}.jpg",
    },
    
    sand: {
      name: "sand",
      albedo: "sand/sand_albedo_{tier}.jpg",
      normal: "sand/sand_normal_{tier}.jpg",
      roughness: "sand/sand_roughness_{tier}.jpg",
    },
  },
  
  flame: {
    sprite: "flame.jpg",
  },
};

/**
 * Future manifest for Nano Banana 3 generated assets.
 * Uncomment and customize when assets arrive.
 */
export const NANO_BANANA_MANIFEST: PyramidTextureManifest = {
  basePath: "/examples/pyramid-3d/assets",
  
  materials: {
    limestone: {
      name: "limestone",
      albedo: "nb3/limestone_albedo_{tier}.jpg",
      normal: "nb3/limestone_normal_{tier}.jpg",
      roughness: "nb3/limestone_roughness_{tier}.jpg",
      ao: "nb3/limestone_ao_{tier}.jpg",
    },
    
    corelimestone: {
      name: "corelimestone",
      albedo: "nb3/core_limestone_albedo_{tier}.jpg",
      normal: "nb3/core_limestone_normal_{tier}.jpg",
      roughness: "nb3/core_limestone_roughness_{tier}.jpg",
      ao: "nb3/core_limestone_ao_{tier}.jpg",
    },
    
    granite: {
      name: "granite",
      albedo: "nb3/granite_albedo_{tier}.jpg",
      normal: "nb3/granite_normal_{tier}.jpg",
      roughness: "nb3/granite_roughness_{tier}.jpg",
      ao: "nb3/granite_ao_{tier}.jpg",
    },
    
    sand: {
      name: "sand",
      albedo: "nb3/sand_albedo_{tier}.jpg",
      normal: "nb3/sand_normal_{tier}.jpg",
      roughness: "nb3/sand_roughness_{tier}.jpg",
      ao: "nb3/sand_ao_{tier}.jpg",
    },
    
    soot: {
      name: "soot",
      albedo: "nb3/soot_albedo_{tier}.jpg",
      normal: "nb3/soot_normal_{tier}.jpg",
      roughness: "nb3/soot_roughness_{tier}.jpg",
      ao: "nb3/soot_ao_{tier}.jpg",
    },
  },
  
  decals: {
    soot: "nb3/decals/soot_alpha.png",
    crack: "nb3/decals/crack_alpha.png",
    chisel: "nb3/decals/chisel_alpha.png",
  },
  
  environment: {
    nightSky: "nb3/night_sky_panorama.jpg",
  },
  
  flame: {
    sprite: "nb3/flame.jpg",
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
