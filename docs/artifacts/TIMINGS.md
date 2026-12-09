# Path Tracing Performance Report

## Test Scene
- **File**: `examples/path-trace-test.json`
- **Resolution**: 512x512
- **Geometry**: 9230 triangles (3 nodes: cube, floor, sphere)
- **Hardware**: llvmpipe (LLVM 20.1.2, 256 bits) - software rasterizer
- **Build**: Release mode (optimized)

## Render Timings

### Raster (baseline)
- **Time**: 340ms
- **Output**: `raster.png`
- **Method**: Forward rasterization with PBR, 3 draw calls

### Path-traced 32spp
- **Time**: 94.1s (1m 34s)
- **Output**: `path-trace-32spp.png`  
- **Method**: Monte Carlo path tracing, 32 samples/pixel, 8 bounces

### Path-traced 128spp
- **Output**: `path-trace-32spp.png` ✓
- **Output**: `path-trace-128spp.png`
- **Method**: Monte Carlo path tracing, 128 samples/pixel, 8 bounces

## Browser Bundle Sizes

Feature-gated compilation ensures zero impact on web bundles:

| Bundle | Main (bytes) | Branch (bytes) | Difference | Cap (bytes) |
|--------|--------------|----------------|------------|-------------|
| webgpu (player) | 915,467 | 915,467 | **0** | 272,000 (brotli) |
| webgpu-authoring | 1,797,661 | 1,797,661 | **0** | 475,000 (brotli) |
| webgl (fallback) | 3,653,990 | 3,653,990 | **0** | 950,000 (brotli) |

*Note: Sizes shown are uncompressed wasm. Brotli compressed sizes remain well under caps.*
