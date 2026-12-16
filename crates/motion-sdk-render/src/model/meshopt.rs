//! Pure-Rust decoder for glTF `EXT_meshopt_compression` buffers.
//!
//! Implements the Khronos `EXT_meshopt_compression` specification (modes
//! `ATTRIBUTES`, `TRIANGLES`, `INDICES` and post-decode filters `NONE`,
//! `OCTAHEDRAL`, `QUATERNION`, `EXPONENTIAL`, `COLOR`) using safe, zero-unsafe
//! Rust with strict bounds checking.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    Attributes,
    Triangles,
    Indices,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Filter {
    None,
    Octahedral,
    Quaternion,
    Exponential,
    Color,
}

impl Mode {
    pub(crate) fn parse(s: &str) -> Result<Self, String> {
        match s {
            "ATTRIBUTES" => Ok(Self::Attributes),
            "TRIANGLES" => Ok(Self::Triangles),
            "INDICES" => Ok(Self::Indices),
            other => Err(format!("EXT_meshopt_compression: unknown mode {other:?}")),
        }
    }
}

impl Filter {
    pub(crate) fn parse(s: Option<&str>) -> Result<Self, String> {
        match s {
            None | Some("NONE") => Ok(Self::None),
            Some("OCTAHEDRAL") => Ok(Self::Octahedral),
            Some("QUATERNION") => Ok(Self::Quaternion),
            Some("EXPONENTIAL") => Ok(Self::Exponential),
            Some("COLOR") => Ok(Self::Color),
            Some(other) => Err(format!("EXT_meshopt_compression: unknown filter {other:?}")),
        }
    }
}

pub(crate) fn decode_gltf_buffer(
    count: usize,
    byte_stride: usize,
    source: &[u8],
    mode: Mode,
    filter: Filter,
) -> Result<Vec<u8>, String> {
    match mode {
        Mode::Attributes => decode_vertex_buffer(count, byte_stride, source, filter),
        Mode::Triangles => decode_index_buffer(count, byte_stride, source),
        Mode::Indices => decode_index_sequence(count, byte_stride, source),
    }
}

#[inline]
fn dezig(v: u32) -> i32 {
    ((v >> 1) ^ 0u32.wrapping_sub(v & 1)) as i32
}

#[inline]
fn read_byte(source: &[u8], offs: &mut usize) -> Result<u8, String> {
    let b = *source
        .get(*offs)
        .ok_or("EXT_meshopt_compression: unexpected end of buffer")?;
    *offs += 1;
    Ok(b)
}

fn read_leb128(source: &[u8], offs: &mut usize) -> Result<u32, String> {
    let mut n = 0u32;
    for shift in (0..35).step_by(7) {
        let b = read_byte(source, offs)?;
        n |= ((b & 0x7f) as u32) << shift;
        if b < 0x80 {
            return Ok(n);
        }
    }
    Err("EXT_meshopt_compression: malformed varint".into())
}

pub(crate) fn decode_vertex_buffer(
    element_count: usize,
    byte_stride: usize,
    source: &[u8],
    filter: Filter,
) -> Result<Vec<u8>, String> {
    if byte_stride == 0 || byte_stride > 256 || byte_stride % 4 != 0 {
        return Err(format!(
            "EXT_meshopt_compression: invalid vertex byteStride {byte_stride}"
        ));
    }
    let header = *source
        .first()
        .ok_or("EXT_meshopt_compression: empty vertex buffer")?;
    if header != 0xa0 && header != 0xa1 {
        return Err(format!(
            "EXT_meshopt_compression: unsupported vertex header 0x{header:02x}"
        ));
    }
    let version = header & 0x0f;

    let max_block_elements = ((0x2000 / byte_stride) & !0x000f).min(0x100);
    let tail_size = if version == 0 {
        byte_stride
    } else {
        byte_stride + byte_stride / 4
    };
    let tail_size_padded = tail_size.max(if version == 0 { 32 } else { 24 });
    if source.len() < 1 + tail_size_padded {
        return Err("EXT_meshopt_compression: truncated vertex buffer".into());
    }
    let data_end = source.len() - tail_size_padded;
    let tail_data_offs = source.len() - tail_size;

    let mut temp_data = source[tail_data_offs..tail_data_offs + byte_stride].to_vec();
    let channels: &[u8] = if version == 0 {
        &[]
    } else {
        &source[tail_data_offs + byte_stride..tail_data_offs + tail_size]
    };

    let out_len = element_count
        .checked_mul(byte_stride)
        .ok_or("EXT_meshopt_compression: output size overflow")?;
    let mut target = vec![0u8; out_len];
    let mut deltas = vec![0u8; max_block_elements * byte_stride];

    const HEADER_MODES: [[u8; 4]; 3] = [
        [0, 2, 4, 8], // v0
        [0, 1, 2, 4], // v1, control 0
        [1, 2, 4, 8], // v1, control 1
    ];

    let mut src_offs = 1usize;
    let mut dst_elem_base = 0usize;
    while dst_elem_base < element_count {
        let block_elems = (element_count - dst_elem_base).min(max_block_elements);
        let group_count = (block_elems + 15) >> 4;
        let block_stride = group_count << 4;
        let header_byte_count = (group_count + 3) >> 2;

        let control_bits_offs = src_offs;
        if version != 0 {
            src_offs += byte_stride / 4;
            if src_offs > data_end {
                return Err("EXT_meshopt_compression: truncated v1 control bits".into());
            }
        }

        deltas[..byte_stride * block_stride].fill(0);

        for byte in 0..byte_stride {
            let delta_base = byte * block_stride;
            let control_mode = if version == 0 {
                0
            } else {
                (source[control_bits_offs + (byte >> 2)] >> ((byte & 3) << 1)) & 3
            };

            if control_mode == 2 {
                continue;
            }
            if control_mode == 3 {
                let end = src_offs + block_elems;
                if end > data_end {
                    return Err("EXT_meshopt_compression: truncated literal channel".into());
                }
                deltas[delta_base..delta_base + block_elems]
                    .copy_from_slice(&source[src_offs..end]);
                src_offs = end;
                continue;
            }

            let header_bits_offs = src_offs;
            src_offs += header_byte_count;
            if src_offs > data_end {
                return Err("EXT_meshopt_compression: truncated group headers".into());
            }

            let mode_table = &HEADER_MODES[if version == 0 {
                0
            } else {
                (control_mode + 1) as usize
            }];

            for group in 0..group_count {
                let mode = (source[header_bits_offs + (group >> 2)] >> ((group & 3) << 1)) & 3;
                let mode_bits = mode_table[mode as usize];
                let delta_offs = delta_base + (group << 4);

                match mode_bits {
                    0 => {}
                    1 => {
                        let src_base = src_offs;
                        src_offs += 2;
                        if src_offs > data_end {
                            return Err("EXT_meshopt_compression: truncated 1-bit group".into());
                        }
                        for m in 0..16 {
                            let shift = m & 7;
                            let mut delta = (source[src_base + (m >> 3)] >> shift) & 1;
                            if delta == 1 {
                                if src_offs >= data_end {
                                    return Err(
                                        "EXT_meshopt_compression: truncated 1-bit sentinel".into(),
                                    );
                                }
                                delta = source[src_offs];
                                src_offs += 1;
                            }
                            deltas[delta_offs + m] = delta;
                        }
                    }
                    2 => {
                        let src_base = src_offs;
                        src_offs += 4;
                        if src_offs > data_end {
                            return Err("EXT_meshopt_compression: truncated 2-bit group".into());
                        }
                        for m in 0..16 {
                            let shift = 6 - ((m & 3) << 1);
                            let mut delta = (source[src_base + (m >> 2)] >> shift) & 3;
                            if delta == 3 {
                                if src_offs >= data_end {
                                    return Err(
                                        "EXT_meshopt_compression: truncated 2-bit sentinel".into(),
                                    );
                                }
                                delta = source[src_offs];
                                src_offs += 1;
                            }
                            deltas[delta_offs + m] = delta;
                        }
                    }
                    4 => {
                        let src_base = src_offs;
                        src_offs += 8;
                        if src_offs > data_end {
                            return Err("EXT_meshopt_compression: truncated 4-bit group".into());
                        }
                        for m in 0..16 {
                            let shift = 4 - ((m & 1) << 2);
                            let mut delta = (source[src_base + (m >> 1)] >> shift) & 0x0f;
                            if delta == 0x0f {
                                if src_offs >= data_end {
                                    return Err(
                                        "EXT_meshopt_compression: truncated 4-bit sentinel".into(),
                                    );
                                }
                                delta = source[src_offs];
                                src_offs += 1;
                            }
                            deltas[delta_offs + m] = delta;
                        }
                    }
                    8 => {
                        let end = src_offs + 16;
                        if end > data_end {
                            return Err("EXT_meshopt_compression: truncated 8-bit group".into());
                        }
                        deltas[delta_offs..delta_offs + 16].copy_from_slice(&source[src_offs..end]);
                        src_offs = end;
                    }
                    _ => unreachable!(),
                }
            }
        }

        for elem in 0..block_elems {
            let dst_elem = dst_elem_base + elem;
            let dst_row = dst_elem * byte_stride;

            for byte_group in (0..byte_stride).step_by(4) {
                let ch_byte = if version == 0 {
                    0
                } else {
                    channels[byte_group >> 2]
                };
                match ch_byte & 3 {
                    0 => {
                        for byte in byte_group..byte_group + 4 {
                            let d = dezig(deltas[byte * block_stride + elem] as u32);
                            let v = (temp_data[byte] as i32).wrapping_add(d) as u8;
                            temp_data[byte] = v;
                            target[dst_row + byte] = v;
                        }
                    }
                    1 => {
                        for byte in (byte_group..byte_group + 4).step_by(2) {
                            let raw = (deltas[byte * block_stride + elem] as u32)
                                | ((deltas[(byte + 1) * block_stride + elem] as u32) << 8);
                            let d = dezig(raw);
                            let prev =
                                u16::from_le_bytes([temp_data[byte], temp_data[byte + 1]]) as i32;
                            let next = prev.wrapping_add(d) as u16;
                            let b = next.to_le_bytes();
                            temp_data[byte] = b[0];
                            temp_data[byte + 1] = b[1];
                            target[dst_row + byte] = b[0];
                            target[dst_row + byte + 1] = b[1];
                        }
                    }
                    2 => {
                        let b = byte_group;
                        let delta = u32::from_le_bytes([
                            deltas[b * block_stride + elem],
                            deltas[(b + 1) * block_stride + elem],
                            deltas[(b + 2) * block_stride + elem],
                            deltas[(b + 3) * block_stride + elem],
                        ]);
                        let prev = u32::from_le_bytes([
                            temp_data[b],
                            temp_data[b + 1],
                            temp_data[b + 2],
                            temp_data[b + 3],
                        ]);
                        let rot = (ch_byte >> 4) as u32;
                        let next = prev ^ delta.rotate_right(rot);
                        let bytes = next.to_le_bytes();
                        temp_data[b..b + 4].copy_from_slice(&bytes);
                        target[dst_row + b..dst_row + b + 4].copy_from_slice(&bytes);
                    }
                    _ => {
                        return Err("EXT_meshopt_compression: invalid v1 channel mode 3".into());
                    }
                }
            }
        }

        dst_elem_base += block_elems;
    }

    if src_offs != data_end {
        return Err(format!(
            "EXT_meshopt_compression: vertex stream length mismatch ({src_offs} != {data_end})"
        ));
    }

    apply_filter(&mut target, element_count, byte_stride, filter)?;
    Ok(target)
}

fn apply_filter(
    target: &mut [u8],
    count: usize,
    byte_stride: usize,
    filter: Filter,
) -> Result<(), String> {
    match filter {
        Filter::None => Ok(()),
        Filter::Octahedral => match byte_stride {
            4 => {
                for chunk in target.chunks_exact_mut(4).take(count) {
                    let x0 = chunk[0] as i8 as f32;
                    let y0 = chunk[1] as i8 as f32;
                    let one = chunk[2] as i8 as f32;
                    if one == 0.0 {
                        return Err("EXT_meshopt_compression: zero octahedral scale".into());
                    }
                    let mut x = x0 / one;
                    let mut y = y0 / one;
                    let z = 1.0 - x.abs() - y.abs();
                    let t = (-z).max(0.0);
                    x -= if x >= 0.0 { t } else { -t };
                    y -= if y >= 0.0 { t } else { -t };
                    let h = 127.0 / (x * x + y * y + z * z).sqrt();
                    chunk[0] = (x * h).round().clamp(-127.0, 127.0) as i8 as u8;
                    chunk[1] = (y * h).round().clamp(-127.0, 127.0) as i8 as u8;
                    chunk[2] = (z * h).round().clamp(-127.0, 127.0) as i8 as u8;
                }
                Ok(())
            }
            8 => {
                for chunk in target.chunks_exact_mut(8).take(count) {
                    let x0 = i16::from_le_bytes([chunk[0], chunk[1]]) as f32;
                    let y0 = i16::from_le_bytes([chunk[2], chunk[3]]) as f32;
                    let one = i16::from_le_bytes([chunk[4], chunk[5]]) as f32;
                    if one == 0.0 {
                        return Err("EXT_meshopt_compression: zero octahedral scale".into());
                    }
                    let mut x = x0 / one;
                    let mut y = y0 / one;
                    let z = 1.0 - x.abs() - y.abs();
                    let t = (-z).max(0.0);
                    x -= if x >= 0.0 { t } else { -t };
                    y -= if y >= 0.0 { t } else { -t };
                    let h = 32767.0 / (x * x + y * y + z * z).sqrt();
                    let rx = (x * h).round().clamp(-32767.0, 32767.0) as i16;
                    let ry = (y * h).round().clamp(-32767.0, 32767.0) as i16;
                    let rz = (z * h).round().clamp(-32767.0, 32767.0) as i16;
                    chunk[0..2].copy_from_slice(&rx.to_le_bytes());
                    chunk[2..4].copy_from_slice(&ry.to_le_bytes());
                    chunk[4..6].copy_from_slice(&rz.to_le_bytes());
                }
                Ok(())
            }
            _ => Err(format!(
                "EXT_meshopt_compression: OCTAHEDRAL filter requires stride 4 or 8, got {byte_stride}"
            )),
        },
        Filter::Quaternion => {
            if byte_stride != 8 {
                return Err(format!(
                    "EXT_meshopt_compression: QUATERNION filter requires stride 8, got {byte_stride}"
                ));
            }
            for chunk in target.chunks_exact_mut(8).take(count) {
                let d0 = i16::from_le_bytes([chunk[0], chunk[1]]);
                let d1 = i16::from_le_bytes([chunk[2], chunk[3]]);
                let d2 = i16::from_le_bytes([chunk[4], chunk[5]]);
                let input_w = i16::from_le_bytes([chunk[6], chunk[7]]);
                let max_c = (input_w & 3) as usize;
                let denom = (input_w | 3) as f64;
                if denom == 0.0 {
                    return Err("EXT_meshopt_compression: zero quaternion scale".into());
                }
                let s = std::f64::consts::FRAC_1_SQRT_2 / denom;
                let x = d0 as f64 * s;
                let y = d1 as f64 * s;
                let z = d2 as f64 * s;
                let w = (1.0 - x * x - y * y - z * z).max(0.0).sqrt();
                let mut q = [0i16; 4];
                q[(max_c + 1) & 3] = (x * 32767.0).round().clamp(-32767.0, 32767.0) as i16;
                q[(max_c + 2) & 3] = (y * 32767.0).round().clamp(-32767.0, 32767.0) as i16;
                q[(max_c + 3) & 3] = (z * 32767.0).round().clamp(-32767.0, 32767.0) as i16;
                q[max_c] = (w * 32767.0).round().clamp(-32767.0, 32767.0) as i16;
                for (k, v) in q.iter().enumerate() {
                    chunk[k * 2..k * 2 + 2].copy_from_slice(&v.to_le_bytes());
                }
            }
            Ok(())
        }
        Filter::Exponential => {
            if byte_stride % 4 != 0 {
                return Err(format!(
                    "EXT_meshopt_compression: EXPONENTIAL filter requires stride multiple of 4, got {byte_stride}"
                ));
            }
            let total_words = count * (byte_stride / 4);
            for chunk in target.chunks_exact_mut(4).take(total_words) {
                let v = i32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                let exp = v >> 24;
                let mantissa = (v << 8) >> 8;
                let scale = f32::from_bits((((exp + 127).clamp(0, 255)) as u32) << 23);
                let f = scale * (mantissa as f32);
                chunk.copy_from_slice(&f.to_le_bytes());
            }
            Ok(())
        }
        Filter::Color => match byte_stride {
            4 => {
                for chunk in target.chunks_exact_mut(4).take(count) {
                    let y = chunk[0] as i32;
                    let co = chunk[1] as i8 as i32;
                    let cg = chunk[2] as i8 as i32;
                    let a_in = chunk[3] as u32;
                    if a_in == 0 {
                        continue;
                    }
                    let alpha_bit = 31 - a_in.leading_zeros();
                    let a_s = (1u32 << (alpha_bit + 1)) - 1;
                    let r = y + co - cg;
                    let g = y + cg;
                    let b = y - co - cg;
                    let mut a = a_in & (a_s >> 1);
                    a = (a << 1) | (a & 1);
                    let ss = 255.0 / (a_s as f32);
                    chunk[0] = (r as f32 * ss).round().clamp(0.0, 255.0) as u8;
                    chunk[1] = (g as f32 * ss).round().clamp(0.0, 255.0) as u8;
                    chunk[2] = (b as f32 * ss).round().clamp(0.0, 255.0) as u8;
                    chunk[3] = (a as f32 * ss).round().clamp(0.0, 255.0) as u8;
                }
                Ok(())
            }
            8 => {
                for chunk in target.chunks_exact_mut(8).take(count) {
                    let y = u16::from_le_bytes([chunk[0], chunk[1]]) as i32;
                    let co = i16::from_le_bytes([chunk[2], chunk[3]]) as i32;
                    let cg = i16::from_le_bytes([chunk[4], chunk[5]]) as i32;
                    let a_in = u16::from_le_bytes([chunk[6], chunk[7]]) as u32;
                    if a_in == 0 {
                        continue;
                    }
                    let alpha_bit = 31 - a_in.leading_zeros();
                    let a_s = (1u32 << (alpha_bit + 1)) - 1;
                    let r = y + co - cg;
                    let g = y + cg;
                    let b = y - co - cg;
                    let mut a = a_in & (a_s >> 1);
                    a = (a << 1) | (a & 1);
                    let ss = 65535.0 / (a_s as f32);
                    let r16 = (r as f32 * ss).round().clamp(0.0, 65535.0) as u16;
                    let g16 = (g as f32 * ss).round().clamp(0.0, 65535.0) as u16;
                    let b16 = (b as f32 * ss).round().clamp(0.0, 65535.0) as u16;
                    let a16 = (a as f32 * ss).round().clamp(0.0, 65535.0) as u16;
                    chunk[0..2].copy_from_slice(&r16.to_le_bytes());
                    chunk[2..4].copy_from_slice(&g16.to_le_bytes());
                    chunk[4..6].copy_from_slice(&b16.to_le_bytes());
                    chunk[6..8].copy_from_slice(&a16.to_le_bytes());
                }
                Ok(())
            }
            _ => Err(format!(
                "EXT_meshopt_compression: COLOR filter requires stride 4 or 8, got {byte_stride}"
            )),
        },
    }
}

struct Fifo<const N: usize> {
    data: [u32; N],
    offset: usize,
}

impl<const N: usize> Fifo<N> {
    fn new() -> Self {
        Self {
            data: [0; N],
            offset: 0,
        }
    }

    #[inline]
    fn read(&self, n: usize) -> u32 {
        self.data[self.offset.wrapping_sub(1 + n) & (N - 1)]
    }

    #[inline]
    fn push(&mut self, v: u32) {
        self.data[self.offset] = v;
        self.offset = (self.offset + 1) & (N - 1);
    }
}

fn write_index(target: &mut [u8], idx: usize, byte_stride: usize, val: u32) {
    let o = idx * byte_stride;
    if byte_stride == 2 {
        target[o..o + 2].copy_from_slice(&(val as u16).to_le_bytes());
    } else {
        target[o..o + 4].copy_from_slice(&val.to_le_bytes());
    }
}

pub(crate) fn decode_index_buffer(
    count: usize,
    byte_stride: usize,
    source: &[u8],
) -> Result<Vec<u8>, String> {
    if count % 3 != 0 {
        return Err("EXT_meshopt_compression: TRIANGLES count must be divisible by 3".into());
    }
    if byte_stride != 2 && byte_stride != 4 {
        return Err(format!(
            "EXT_meshopt_compression: TRIANGLES stride must be 2 or 4, got {byte_stride}"
        ));
    }
    let tri_count = count / 3;
    if source.len() < 1 + tri_count + 16 {
        return Err("EXT_meshopt_compression: truncated TRIANGLES buffer".into());
    }
    if source[0] != 0xe1 {
        return Err(format!(
            "EXT_meshopt_compression: unsupported TRIANGLES header 0x{:02x}",
            source[0]
        ));
    }

    let mut code_offs = 1usize;
    let mut data_offs = code_offs + tri_count;
    let codeaux_offs = source.len() - 16;

    let mut next = 0u32;
    let mut last = 0u32;
    let mut edgefifo = Fifo::<32>::new();
    let mut vertexfifo = Fifo::<16>::new();

    let mut target = vec![0u8; count * byte_stride];
    let mut dst_idx = 0usize;

    let decode_idx = |last: &mut u32, v: u32| -> u32 {
        *last = last.wrapping_add(dezig(v) as u32);
        *last
    };

    for _ in 0..tri_count {
        let code = source[code_offs];
        code_offs += 1;
        let b0 = (code >> 4) as usize;
        let b1 = (code & 0x0f) as usize;

        if b0 < 0x0f {
            let a = edgefifo.read(b0 << 1);
            let b = edgefifo.read((b0 << 1) + 1);
            let c = if b1 == 0x00 {
                let v = next;
                next = next.wrapping_add(1);
                vertexfifo.push(v);
                v
            } else if b1 < 0x0d {
                vertexfifo.read(b1)
            } else if b1 == 0x0d {
                last = last.wrapping_sub(1);
                vertexfifo.push(last);
                last
            } else if b1 == 0x0e {
                last = last.wrapping_add(1);
                vertexfifo.push(last);
                last
            } else {
                let v = read_leb128(&source[..codeaux_offs], &mut data_offs)?;
                let idx = decode_idx(&mut last, v);
                vertexfifo.push(idx);
                idx
            };

            edgefifo.push(b);
            edgefifo.push(c);
            edgefifo.push(c);
            edgefifo.push(a);

            write_index(&mut target, dst_idx, byte_stride, a);
            write_index(&mut target, dst_idx + 1, byte_stride, b);
            write_index(&mut target, dst_idx + 2, byte_stride, c);
            dst_idx += 3;
        } else {
            let (a, b, c) = if b1 < 0x0e {
                let e = source[codeaux_offs + b1];
                let z = (e >> 4) as usize;
                let w = (e & 0x0f) as usize;

                let a = next;
                next = next.wrapping_add(1);
                let b = if z == 0 {
                    let v = next;
                    next = next.wrapping_add(1);
                    v
                } else {
                    vertexfifo.read(z - 1)
                };
                let c = if w == 0 {
                    let v = next;
                    next = next.wrapping_add(1);
                    v
                } else {
                    vertexfifo.read(w - 1)
                };

                vertexfifo.push(a);
                if z == 0 {
                    vertexfifo.push(b);
                }
                if w == 0 {
                    vertexfifo.push(c);
                }
                (a, b, c)
            } else {
                let e = read_byte(&source[..codeaux_offs], &mut data_offs)?;
                if e == 0 {
                    next = 0;
                }
                let z = (e >> 4) as usize;
                let w = (e & 0x0f) as usize;

                let a = if b1 == 0x0e {
                    let v = next;
                    next = next.wrapping_add(1);
                    v
                } else {
                    let v = read_leb128(&source[..codeaux_offs], &mut data_offs)?;
                    decode_idx(&mut last, v)
                };
                let b = if z == 0 {
                    let v = next;
                    next = next.wrapping_add(1);
                    v
                } else if z == 0x0f {
                    let v = read_leb128(&source[..codeaux_offs], &mut data_offs)?;
                    decode_idx(&mut last, v)
                } else {
                    vertexfifo.read(z - 1)
                };
                let c = if w == 0 {
                    let v = next;
                    next = next.wrapping_add(1);
                    v
                } else if w == 0x0f {
                    let v = read_leb128(&source[..codeaux_offs], &mut data_offs)?;
                    decode_idx(&mut last, v)
                } else {
                    vertexfifo.read(w - 1)
                };

                vertexfifo.push(a);
                if z == 0 || z == 0x0f {
                    vertexfifo.push(b);
                }
                if w == 0 || w == 0x0f {
                    vertexfifo.push(c);
                }
                (a, b, c)
            };

            edgefifo.push(a);
            edgefifo.push(b);
            edgefifo.push(b);
            edgefifo.push(c);
            edgefifo.push(c);
            edgefifo.push(a);

            write_index(&mut target, dst_idx, byte_stride, a);
            write_index(&mut target, dst_idx + 1, byte_stride, b);
            write_index(&mut target, dst_idx + 2, byte_stride, c);
            dst_idx += 3;
        }
    }

    if data_offs != codeaux_offs {
        return Err(format!(
            "EXT_meshopt_compression: TRIANGLES stream length mismatch ({data_offs} != {codeaux_offs})"
        ));
    }

    Ok(target)
}

pub(crate) fn decode_index_sequence(
    count: usize,
    byte_stride: usize,
    source: &[u8],
) -> Result<Vec<u8>, String> {
    if byte_stride != 2 && byte_stride != 4 {
        return Err(format!(
            "EXT_meshopt_compression: INDICES stride must be 2 or 4, got {byte_stride}"
        ));
    }
    let header = *source
        .first()
        .ok_or("EXT_meshopt_compression: empty INDICES buffer")?;
    if header != 0xd1 {
        return Err(format!(
            "EXT_meshopt_compression: unsupported INDICES header 0x{header:02x}"
        ));
    }
    let mut offs = 1usize;
    let mut last = [0u32; 2];
    let mut target = vec![0u8; count * byte_stride];

    for i in 0..count {
        let v = read_leb128(source, &mut offs)?;
        let b = (v & 1) as usize;
        let delta = dezig(v >> 1) as u32;
        last[b] = last[b].wrapping_add(delta);
        write_index(&mut target, i, byte_stride, last[b]);
    }

    let trailer = source.len().saturating_sub(offs);
    if trailer != 0 && trailer != 4 {
        return Err(format!(
            "EXT_meshopt_compression: INDICES stream length mismatch ({offs} vs {})",
            source.len()
        ));
    }

    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Model;

    // Fixtures generated with official `meshoptimizer` (MIT) JS/WASM encoder.
    const VRAW: &[u8] = &[
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xc0, 0xbf, 0x00, 0x00, 0x00, 0x40, 0xd7, 0x61, 0x47,
        0x3f, 0x00, 0x00, 0xa0, 0xbf, 0xa7, 0xca, 0xeb, 0x3f, 0xa6, 0xa4, 0xb7, 0x3f, 0x00, 0x00,
        0x80, 0xbf, 0x5f, 0x5b, 0xb2, 0x3f, 0x1d, 0x9a, 0xee, 0x3f, 0x00, 0x00, 0x40, 0xbf, 0xf5,
        0x86, 0x39, 0x3f, 0x0e, 0xe4, 0xff, 0x3f, 0x00, 0x00, 0x00, 0xbf, 0xd6, 0x33, 0x6f, 0xbd,
        0xb7, 0xc7, 0xe8, 0x3f, 0x00, 0x00, 0x80, 0xbe, 0x33, 0x11, 0x55, 0xbf, 0x28, 0xeb, 0xac,
        0x3f, 0x00, 0x00, 0x00, 0x00, 0xd6, 0xc5, 0xbc, 0xbf, 0x91, 0x83, 0x2b, 0x3f, 0x00, 0x00,
        0x80, 0x3e, 0x7c, 0x35, 0xf1, 0xbf, 0xba, 0x19, 0xef, 0xbd, 0x00, 0x00, 0x00, 0x3f, 0x3f,
        0x90, 0xff, 0xbf, 0x0a, 0x92, 0x62, 0xbf, 0x00, 0x00, 0x40, 0x3f, 0xf6, 0x91, 0xe5, 0xbf,
        0xcf, 0xbd, 0xc1, 0xbf, 0x00, 0x00, 0x80, 0x3f, 0x30, 0x55, 0xa7, 0xbf, 0x32, 0x9c, 0xf3,
        0xbf, 0x00, 0x00, 0xa0, 0x3f, 0xbc, 0x5a, 0x1d, 0xbf, 0xa5, 0x04, 0xff, 0xbf, 0x00, 0x00,
        0xc0, 0x3f, 0xab, 0x32, 0x33, 0x3e, 0x16, 0x2a, 0xe2, 0xbf, 0x00, 0x00, 0xe0, 0x3f, 0x6b,
        0xe1, 0x6f, 0x3f, 0xb1, 0x9a, 0xa1, 0xbf, 0x00, 0x00, 0x00, 0x40, 0x7c, 0x8b, 0xc6, 0x3f,
        0x8c, 0x0f, 0x0f, 0xbf, 0x00, 0x00, 0x10, 0x40, 0xb8, 0xcd, 0xf5, 0x3f, 0x59, 0xb1, 0x6e,
        0x3e, 0x00, 0x00, 0x20, 0x40, 0x5e, 0x41, 0xfe, 0x3f, 0x6d, 0xfc, 0x7c, 0x3f, 0x00, 0x00,
        0x30, 0x40, 0xd5, 0x90, 0xde, 0x3f, 0xd1, 0x2d, 0xcb, 0x3f, 0x00, 0x00, 0x40, 0x40, 0xe9,
        0xbc, 0x9b, 0x3f, 0x95, 0xc9, 0xf7, 0x3f, 0x00, 0x00, 0x50, 0x40, 0x21, 0xa5, 0x00, 0x3f,
    ];
    const VENC0: &[u8] = &[
        0xa0, 0x07, 0x00, 0x51, 0x61, 0xee, 0x1d, 0xad, 0xe2, 0xd2, 0x52, 0xa0, 0x75, 0xc6, 0xe6,
        0xe2, 0xc9, 0x49, 0xff, 0x00, 0x00, 0x00, 0x65, 0x28, 0xc8, 0x77, 0x07, 0x00, 0xc2, 0x86,
        0x13, 0x94, 0x39, 0x48, 0xcf, 0xd3, 0xf2, 0x56, 0x41, 0xd0, 0x4c, 0xe0, 0xea, 0xff, 0x00,
        0x00, 0x00, 0xbb, 0x96, 0x62, 0xc7, 0x07, 0x00, 0x8e, 0xe0, 0x6e, 0x22, 0x2d, 0x77, 0xfe,
        0x77, 0xe6, 0xbe, 0x64, 0x18, 0x39, 0x81, 0xdc, 0xff, 0x00, 0x00, 0x00, 0xbe, 0x1c, 0x9e,
        0x58, 0x05, 0x30, 0x00, 0xf0, 0x00, 0x7e, 0xfc, 0x04, 0xe0, 0x00, 0x00, 0x00, 0xfe, 0x00,
        0x00, 0x07, 0x00, 0x3f, 0x3f, 0x7f, 0x7f, 0xff, 0xff, 0xff, 0xff, 0x80, 0x80, 0x40, 0x40,
        0x40, 0x40, 0x20, 0xff, 0x00, 0x00, 0x00, 0x20, 0x20, 0x20, 0x20, 0x01, 0x00, 0x1f, 0x80,
        0x08, 0x84, 0x7c, 0x07, 0x00, 0xb1, 0x8f, 0xd3, 0x3d, 0xba, 0xb9, 0xb3, 0x79, 0x91, 0x74,
        0xe7, 0x21, 0x7f, 0x22, 0x78, 0xff, 0x00, 0x00, 0x00, 0xb3, 0xee, 0x28, 0x70, 0x07, 0x00,
        0x6b, 0xdd, 0x56, 0xa5, 0x43, 0x97, 0xe0, 0xb6, 0x02, 0x77, 0x0a, 0x4f, 0xa1, 0xab, 0x84,
        0xff, 0x00, 0x00, 0x00, 0xe8, 0x9e, 0x58, 0x2d, 0x07, 0x00, 0x29, 0x71, 0xf1, 0x6c, 0x33,
        0xce, 0x6a, 0x1c, 0x33, 0x7b, 0xec, 0x2c, 0x78, 0xae, 0x5e, 0xff, 0x00, 0x00, 0x00, 0x12,
        0x3f, 0x85, 0xca, 0x01, 0x10, 0xf0, 0x00, 0xe0, 0xfc, 0x04, 0xfe, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xc0, 0xbf, 0x00, 0x00, 0x00, 0x40,
    ];
    const VENC1: &[u8] = &[
        0xa1, 0x7f, 0x3a, 0x3f, 0x00, 0x51, 0x61, 0xee, 0x1d, 0xad, 0xe2, 0xd2, 0x52, 0xa0, 0x75,
        0xc6, 0xe6, 0xe2, 0xc9, 0x49, 0x65, 0x28, 0xc8, 0x77, 0x00, 0xc2, 0x86, 0x13, 0x94, 0x39,
        0x48, 0xcf, 0xd3, 0xf2, 0x56, 0x41, 0xd0, 0x4c, 0xe0, 0xea, 0xbb, 0x96, 0x62, 0xc7, 0x00,
        0x8e, 0xe0, 0x6e, 0x22, 0x2d, 0x77, 0xfe, 0x77, 0xe6, 0xbe, 0x64, 0x18, 0x39, 0x81, 0xdc,
        0xbe, 0x1c, 0x9e, 0x58, 0x00, 0x02, 0x03, 0x7e, 0xfc, 0x04, 0x03, 0x00, 0xfe, 0x02, 0x00,
        0x3f, 0x3f, 0x7f, 0x7f, 0xff, 0x00, 0x00, 0x00, 0x80, 0x80, 0x40, 0x40, 0x40, 0x40, 0x20,
        0x20, 0x20, 0x20, 0x20, 0x01, 0xc0, 0x01, 0x83, 0x7d, 0x01, 0x00, 0xb1, 0x8f, 0xd3, 0x3d,
        0xba, 0xb9, 0xb3, 0x79, 0x91, 0x74, 0xe7, 0x21, 0x7f, 0x22, 0x78, 0xb3, 0xee, 0x28, 0x70,
        0x00, 0x6b, 0xdd, 0x56, 0xa5, 0x43, 0x97, 0xe0, 0xb6, 0x02, 0x77, 0x0a, 0x4f, 0xa1, 0xab,
        0x84, 0xe8, 0x9e, 0x58, 0x2d, 0x00, 0x29, 0x71, 0xf1, 0x6c, 0x33, 0xce, 0x6a, 0x1c, 0x33,
        0x7b, 0xec, 0x2c, 0x78, 0xae, 0x5e, 0x12, 0x3f, 0x85, 0xca, 0x01, 0x32, 0x30, 0x01, 0xfc,
        0x04, 0xfe, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0xc0, 0xbf, 0x00, 0x00, 0x00, 0x40, 0x00, 0x01, 0x00,
    ];
    const OCTENC: &[u8] = &[
        0xa1, 0x6f, 0x00, 0x00, 0xfe, 0xfd, 0x00, 0xfe, 0xfd, 0x18, 0x00, 0xa2, 0xa1, 0xfe, 0x04,
        0xfe, 0x00, 0xe5, 0x00, 0x04, 0x00, 0xfd, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x7f, 0x00,
        0x00,
    ];
    const OCTREF: &[u8] = &[
        0x00, 0x00, 0x7f, 0x00, 0x00, 0x6e, 0x3f, 0x00, 0x7f, 0x00, 0x00, 0x81, 0x00, 0x7f, 0x00,
        0x81, 0x00, 0x81, 0x00, 0x81, 0x7f, 0x00, 0x00, 0x81, 0x00, 0x00, 0x7f, 0x81, 0x0d, 0x82,
        0x00, 0x81,
    ];
    const QENC: &[u8] = &[
        0xa1, 0xff, 0xbf, 0x00, 0x00, 0x04, 0x01, 0x00, 0x00, 0x1d, 0x10, 0x00, 0x01, 0x02, 0x02,
        0x00, 0x0e, 0x0d, 0x0f, 0x00, 0x01, 0xb0, 0xaf, 0x00, 0x10, 0x0b, 0x0c, 0x00, 0x02, 0x00,
        0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0xff, 0x07, 0x00, 0x00, 0x01, 0xf8, 0xfe, 0x07, 0x00, 0x00,
    ];
    const QREF: &[u8] = &[
        0x00, 0x00, 0x7e, 0xa5, 0x00, 0x00, 0x82, 0x5a, 0x82, 0x5a, 0x82, 0x5a, 0x00, 0x00, 0x00,
        0x00, 0x7e, 0xa5, 0x00, 0x00, 0xfa, 0xbf, 0xf9, 0x3f, 0x00, 0x00, 0x82, 0x5a, 0x00, 0x00,
        0x7e, 0xa5,
    ];
    const EXPENC: &[u8] = &[
        0xa1, 0xde, 0xde, 0xde, 0x00, 0x40, 0x14, 0x13, 0x7f, 0x1f, 0x00, 0x10, 0x00, 0x01, 0x00,
        0x03, 0x0c, 0x05, 0x07, 0x0e, 0x00, 0x9f, 0x37, 0xb8, 0x00, 0x3f, 0x00, 0x0a, 0x00, 0x01,
        0x02, 0x00, 0x01, 0x04, 0x00, 0x0b, 0x00, 0x00, 0x88, 0x00, 0x20, 0x1b, 0x1c, 0x00, 0x02,
        0x00, 0x02, 0x00, 0x02, 0x07, 0x06, 0x04, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0xf2, 0x00, 0x30, 0x00, 0xf3, 0x00, 0xdc, 0xff, 0xf4, 0x00,
        0x00, 0x00,
    ];
    const EXPREF: &[u8] = &[
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xc0, 0x3f, 0x00, 0x00, 0x10, 0xc0, 0x00, 0x00, 0x00,
        0x3e, 0x00, 0x00, 0x00, 0xbf, 0x00, 0x00, 0x80, 0x40, 0x00, 0x00, 0x28, 0x41, 0x00, 0x00,
        0x70, 0xc0, 0x00, 0x00, 0x80, 0x3e, 0x00, 0x00, 0x80, 0x3f, 0x00, 0x00, 0x00, 0x40, 0x00,
        0x00, 0x40, 0x40, 0x00, 0x00, 0x80, 0xbd, 0x00, 0x00, 0x00, 0x3d, 0x00, 0x00, 0x08, 0x41,
        0x00, 0x00, 0x40, 0xc1, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x40, 0x3f,
    ];
    const TRIU16: &[u8] = &[
        0x00, 0x00, 0x01, 0x00, 0x02, 0x00, 0x02, 0x00, 0x01, 0x00, 0x03, 0x00, 0x02, 0x00, 0x03,
        0x00, 0x04, 0x00, 0x04, 0x00, 0x03, 0x00, 0x05, 0x00, 0x00, 0x00, 0x02, 0x00, 0x04, 0x00,
        0x05, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x07, 0x00, 0x08, 0x00, 0x08, 0x00, 0x07,
        0x00, 0x09, 0x00, 0x0a, 0x00, 0x0b, 0x00, 0x0c, 0x00, 0x0c, 0x00, 0x0b, 0x00, 0x0d, 0x00,
        0x01, 0x00, 0x05, 0x00, 0x09, 0x00, 0x0d, 0x00, 0x09, 0x00, 0x05, 0x00,
    ];
    const TRIENC16: &[u8] = &[
        0xe1, 0xf0, 0x10, 0x00, 0x10, 0x25, 0xaf, 0xf0, 0x10, 0xf0, 0x10, 0xa4, 0x1f, 0x0a, 0x10,
        0x00, 0x76, 0x87, 0x56, 0x67, 0x78, 0xa9, 0x86, 0x65, 0x89, 0x68, 0x98, 0x01, 0x69, 0x00,
        0x00,
    ];
    const TRIU32: &[u8] = &[
        0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00,
        0x00, 0x01, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x03, 0x00,
        0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x00, 0x05,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00,
        0x05, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00,
        0x00, 0x07, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x07, 0x00,
        0x00, 0x00, 0x09, 0x00, 0x00, 0x00, 0x0a, 0x00, 0x00, 0x00, 0x0b, 0x00, 0x00, 0x00, 0x0c,
        0x00, 0x00, 0x00, 0x0c, 0x00, 0x00, 0x00, 0x0b, 0x00, 0x00, 0x00, 0x0d, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x00, 0x00, 0x05, 0x00, 0x00, 0x00, 0x09, 0x00, 0x00, 0x00, 0x0d, 0x00, 0x00,
        0x00, 0x09, 0x00, 0x00, 0x00, 0x05, 0x00, 0x00, 0x00,
    ];
    const TRIENC32: &[u8] = &[
        0xe1, 0xf0, 0x10, 0x00, 0x10, 0x25, 0xaf, 0xf0, 0x10, 0xf0, 0x10, 0xa4, 0x1f, 0x0a, 0x10,
        0x00, 0x76, 0x87, 0x56, 0x67, 0x78, 0xa9, 0x86, 0x65, 0x89, 0x68, 0x98, 0x01, 0x69, 0x00,
        0x00,
    ];
    const SEQU16: &[u8] = &[
        0x00, 0x00, 0x01, 0x00, 0x02, 0x00, 0x05, 0x00, 0x04, 0x00, 0x08, 0x00, 0x0c, 0x00, 0x0b,
        0x00, 0x14, 0x00, 0x19, 0x00,
    ];
    const SEQENC16: &[u8] = &[
        0xd1, 0x00, 0x04, 0x04, 0x0c, 0x02, 0x10, 0x10, 0x02, 0x24, 0x14, 0x00, 0x00, 0x00, 0x00,
    ];

    #[test]
    fn roundtrip_attributes_v0_and_v1() {
        let out0 = decode_vertex_buffer(20, 12, VENC0, Filter::None).unwrap();
        assert_eq!(out0, VRAW);
        let out1 = decode_vertex_buffer(20, 12, VENC1, Filter::None).unwrap();
        assert_eq!(out1, VRAW);
    }

    #[test]
    fn roundtrip_filters_oct_quat_exp() {
        let oct = decode_vertex_buffer(8, 4, OCTENC, Filter::Octahedral).unwrap();
        assert_eq!(oct, OCTREF);

        let quat = decode_vertex_buffer(4, 8, QENC, Filter::Quaternion).unwrap();
        assert_eq!(quat, QREF);

        let exp = decode_vertex_buffer(6, 12, EXPENC, Filter::Exponential).unwrap();
        assert_eq!(exp, EXPREF);
    }

    fn assert_same_triangles_winding(actual: &[u32], expected: &[u32]) {
        assert_eq!(actual.len(), expected.len());
        for (a, e) in actual.chunks_exact(3).zip(expected.chunks_exact(3)) {
            let cyc = (a == e)
                || (a[0] == e[1] && a[1] == e[2] && a[2] == e[0])
                || (a[0] == e[2] && a[1] == e[0] && a[2] == e[1]);
            assert!(cyc, "triangle winding mismatch: got {a:?}, expected {e:?}");
        }
    }

    #[test]
    fn roundtrip_triangles_and_index_sequence() {
        let t16 = decode_index_buffer(36, 2, TRIENC16).unwrap();
        let got16: Vec<u32> = t16
            .chunks_exact(2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]) as u32)
            .collect();
        let exp16: Vec<u32> = TRIU16
            .chunks_exact(2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]) as u32)
            .collect();
        assert_same_triangles_winding(&got16, &exp16);
        // Exact match with official MeshoptDecoder.decodeIndexBuffer output
        assert_eq!(
            got16,
            vec![
                0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 2, 4, 0, 1, 0, 5, 6, 7, 8, 8, 7, 9, 10, 11, 12,
                12, 11, 13, 1, 5, 9, 9, 5, 13
            ]
        );

        let t32 = decode_index_buffer(36, 4, TRIENC32).unwrap();
        let got32: Vec<u32> = t32
            .chunks_exact(4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        let exp32: Vec<u32> = TRIU32
            .chunks_exact(4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();
        assert_same_triangles_winding(&got32, &exp32);
        assert_eq!(got32, got16);

        let s16 = decode_index_sequence(10, 2, SEQENC16).unwrap();
        assert_eq!(s16, SEQU16);
    }

    #[test]
    fn rejects_malformed_streams() {
        assert!(decode_vertex_buffer(4, 12, &[], Filter::None).is_err());
        assert!(decode_vertex_buffer(4, 3, VENC0, Filter::None).is_err());
        assert!(decode_vertex_buffer(4, 12, &[0x99, 0, 0], Filter::None).is_err());
        assert!(decode_index_buffer(5, 2, TRIENC16).is_err());
        assert!(decode_index_buffer(36, 3, TRIENC16).is_err());
        assert!(decode_index_sequence(10, 2, &[0x00]).is_err());
    }

    #[test]
    fn glb_parse_with_ext_meshopt_compression_and_fallback_buffer() {
        // Pack VENC1 (20 vertices) and TRIENC16 (36 indices = 12 tris) into a
        // real GLB using a fallback buffer 1 and compressed data in buffer 0.
        let mut bin = Vec::new();
        let v_off = bin.len();
        bin.extend_from_slice(VENC1);
        while bin.len() % 4 != 0 {
            bin.push(0);
        }
        let i_off = bin.len();
        bin.extend_from_slice(TRIENC16);
        while bin.len() % 4 != 0 {
            bin.push(0);
        }

        let doc = serde_json::json!({
            "asset": { "version": "2.0" },
            "extensionsUsed": ["EXT_meshopt_compression"],
            "extensionsRequired": ["EXT_meshopt_compression"],
            "buffers": [
                { "byteLength": bin.len() },
                {
                    "byteLength": VRAW.len() + TRIU16.len(),
                    "extensions": { "EXT_meshopt_compression": { "fallback": true } }
                }
            ],
            "bufferViews": [
                {
                    "buffer": 1,
                    "byteOffset": 0,
                    "byteLength": VRAW.len(),
                    "byteStride": 12,
                    "extensions": {
                        "EXT_meshopt_compression": {
                            "buffer": 0,
                            "byteOffset": v_off,
                            "byteLength": VENC1.len(),
                            "byteStride": 12,
                            "count": 20,
                            "mode": "ATTRIBUTES"
                        }
                    }
                },
                {
                    "buffer": 1,
                    "byteOffset": VRAW.len(),
                    "byteLength": TRIU16.len(),
                    "extensions": {
                        "EXT_meshopt_compression": {
                            "buffer": 0,
                            "byteOffset": i_off,
                            "byteLength": TRIENC16.len(),
                            "byteStride": 2,
                            "count": 36,
                            "mode": "TRIANGLES"
                        }
                    }
                }
            ],
            "accessors": [
                { "bufferView": 0, "componentType": 5126, "count": 20, "type": "VEC3" },
                { "bufferView": 1, "componentType": 5123, "count": 36, "type": "SCALAR" }
            ],
            "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0 }, "indices": 1 }] }],
            "nodes": [{ "mesh": 0 }],
            "scenes": [{ "nodes": [0] }],
            "scene": 0
        });

        let mut json_bytes = serde_json::to_vec(&doc).unwrap();
        while json_bytes.len() % 4 != 0 {
            json_bytes.push(b' ');
        }
        let total = 12 + 8 + json_bytes.len() + 8 + bin.len();
        let mut glb = Vec::with_capacity(total);
        glb.extend_from_slice(b"glTF");
        glb.extend_from_slice(&2u32.to_le_bytes());
        glb.extend_from_slice(&(total as u32).to_le_bytes());
        glb.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
        glb.extend_from_slice(b"JSON");
        glb.extend_from_slice(&json_bytes);
        glb.extend_from_slice(&(bin.len() as u32).to_le_bytes());
        glb.extend_from_slice(b"BIN\0");
        glb.extend_from_slice(&bin);

        let model = Model::parse(&glb, &mut |_| Err("unexpected external uri".into())).unwrap();
        let mesh = model.select(None, None);
        assert_eq!(mesh.vertices.len(), 20);
        assert_eq!(mesh.indices.len(), 36);
        assert!((mesh.vertices[0].position[1] - (-1.5)).abs() < 1e-5);
        assert!((mesh.vertices[0].position[2] - 2.0).abs() < 1e-5);
        assert_eq!(&mesh.indices[0..6], &[0, 1, 2, 2, 1, 3]);
    }
}
