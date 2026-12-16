// The mesh fragment entry points of native builds, appended to mesh.wgsl
// once its `fs_mesh` body is renamed `mesh_shade` (mesh_pass.rs). Soft
// cut-outs and strands write their coverage as a sample mask rather than
// through the pipeline's alpha-to-coverage: that maps the same alpha to
// the same samples, so strands finer than a pixel, which all have about
// the same coverage, would land on the same sample and never add up. Here
// the samples taken rotate with the strand and the pixel.

@fragment
fn fs_mesh(in: VsOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    return mesh_shade(in, front);
}

struct CoverageOut {
    @location(0) color: vec4<f32>,
    @builtin(sample_mask) mask: u32,
};

@fragment
fn fs_coverage(in: VsOut, @builtin(front_facing) front: bool, @builtin(sample_mask) covered: u32) -> CoverageOut {
    let c = mesh_shade(in, front);
    let n = u32(clamp(frame.style.w, 1.0, 32.0));
    let full = select((1u << n) - 1u, 0xffffffffu, n >= 32u);
    let inside = covered & full;
    let p = floor(in.clip.xy);
    // Of the samples the triangle covers, keep its coverage's share. The
    // rounding threshold and the first sample taken are hashed from the
    // strand (or card fragment) as well as the pixel: from the pixel alone
    // every strand crossing it would round the same way.
    let id = in.uv1.y * 61.7 + in.uv.y * 3.1;
    let ign = fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
    let h = fract(sin(dot(vec3<f32>(p, id), vec3<f32>(12.9898, 78.233, 37.719))) * 43758.547);
    let noise = fract(ign + fract(sin(id * 12.9898) * 43758.547));
    let k = u32(clamp(c.a, 0.0, 1.0) * f32(countOneBits(inside)) + noise);
    let turn = u32(h * f32(n)) % n;
    var mask = 0u;
    var taken = 0u;
    for (var i = 0u; i < n; i = i + 1u) {
        let bit = 1u << ((i + turn) % n);
        if ((inside & bit) != 0u && taken < k) {
            mask = mask | bit;
            taken = taken + 1u;
        }
    }
    var out: CoverageOut;
    out.color = vec4<f32>(c.rgb, 1.0);
    out.mask = mask;
    return out;
}
