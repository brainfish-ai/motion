//! A minimal MP4 writer for one H.264 video track.
//!
//! Samples (length-prefixed NAL units) stream to a temporary file next to
//! the output; `finish` writes `ftyp`, then `moov` (so playback can start
//! before the download ends, "fast start"), then the sample data.

use std::fs::File;
use std::io::{BufWriter, Read, Seek, Write};
use std::path::{Path, PathBuf};

use crate::ExportError;

/// Summary of a written file.
#[derive(Debug, Clone, PartialEq)]
pub struct Mp4Info {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub frames: u32,
    pub sync_frames: u32,
    pub bytes: u64,
}

pub struct Mp4Muxer {
    path: PathBuf,
    tmp_path: PathBuf,
    tmp: BufWriter<File>,
    width: u32,
    height: u32,
    fps: u32,
    sps: Option<Vec<u8>>,
    pps: Option<Vec<u8>>,
    sizes: Vec<u32>,
    sync: Vec<u32>,
    data_len: u64,
}

impl Mp4Muxer {
    pub fn create(path: &Path, width: u32, height: u32, fps: u32) -> Result<Self, ExportError> {
        let mut tmp_path = path.as_os_str().to_owned();
        tmp_path.push(".mdat.tmp");
        let tmp_path = PathBuf::from(tmp_path);
        Ok(Self {
            path: path.to_path_buf(),
            tmp: BufWriter::new(
                File::options()
                    .read(true)
                    .write(true)
                    .create(true)
                    .truncate(true)
                    .open(&tmp_path)?,
            ),
            tmp_path,
            width,
            height,
            fps,
            sps: None,
            pps: None,
            sizes: Vec::new(),
            sync: Vec::new(),
            data_len: 0,
        })
    }

    /// Add one frame given as Annex-B NAL units (start codes optional).
    /// Parameter sets go to the sample description; slices to the sample.
    pub fn push_frame<'a>(
        &mut self,
        nals: impl IntoIterator<Item = &'a [u8]>,
    ) -> Result<(), ExportError> {
        let mut size = 0u32;
        let mut is_sync = false;
        for nal in nals {
            let nal = strip_start_code(nal);
            let Some(&header) = nal.first() else {
                continue;
            };
            match header & 0x1f {
                7 => {
                    self.sps.get_or_insert_with(|| nal.to_vec());
                }
                8 => {
                    self.pps.get_or_insert_with(|| nal.to_vec());
                }
                // Access unit delimiters and filler are dropped.
                9 | 12 => {}
                kind => {
                    is_sync |= kind == 5;
                    self.tmp.write_all(&(nal.len() as u32).to_be_bytes())?;
                    self.tmp.write_all(nal)?;
                    size += 4 + nal.len() as u32;
                }
            }
        }
        if size == 0 {
            return Err(ExportError::Encode(
                "encoder produced an empty frame".into(),
            ));
        }
        self.sizes.push(size);
        if is_sync {
            self.sync.push(self.sizes.len() as u32);
        }
        self.data_len += size as u64;
        Ok(())
    }

    /// Write the final file and remove the temporary one.
    pub fn finish(mut self) -> Result<Mp4Info, ExportError> {
        self.tmp.flush()?;
        let (Some(sps), Some(pps)) = (self.sps.take(), self.pps.take()) else {
            return Err(ExportError::Encode("no SPS/PPS from the encoder".into()));
        };
        if sps.len() < 4 {
            return Err(ExportError::Encode("SPS too short".into()));
        }
        let ftyp = bx(b"ftyp", {
            let mut b = Vec::new();
            b.extend_from_slice(b"isom");
            b.extend_from_slice(&0x200u32.to_be_bytes());
            for brand in [b"isom", b"iso2", b"avc1", b"mp41"] {
                b.extend_from_slice(brand);
            }
            b
        });
        // moov's size doesn't depend on the chunk offset width we pick, so
        // build once to measure, then again with the real offset.
        let large = self.data_len > u32::MAX as u64 - (1 << 20);
        let probe = self.moov(&sps, &pps, 0, large);
        let mdat_header = if large { 16 } else { 8 };
        let offset = (ftyp.len() + probe.len()) as u64 + mdat_header;
        let moov = self.moov(&sps, &pps, offset, large);
        debug_assert_eq!(moov.len(), probe.len());

        let mut out = BufWriter::new(File::create(&self.path)?);
        out.write_all(&ftyp)?;
        out.write_all(&moov)?;
        if large {
            out.write_all(&1u32.to_be_bytes())?;
            out.write_all(b"mdat")?;
            out.write_all(&(self.data_len + 16).to_be_bytes())?;
        } else {
            out.write_all(&((self.data_len + 8) as u32).to_be_bytes())?;
            out.write_all(b"mdat")?;
        }
        let tmp = self.tmp.get_mut();
        tmp.rewind()?;
        let copied = std::io::copy(&mut (&mut *tmp).take(self.data_len), &mut out)?;
        out.flush()?;
        std::fs::remove_file(&self.tmp_path)?;
        if copied != self.data_len {
            return Err(ExportError::Encode("short sample data".into()));
        }
        Ok(Mp4Info {
            width: self.width,
            height: self.height,
            fps: self.fps,
            frames: self.sizes.len() as u32,
            sync_frames: self.sync.len() as u32,
            bytes: (ftyp.len() + moov.len()) as u64 + mdat_header + self.data_len,
        })
    }

    fn moov(&self, sps: &[u8], pps: &[u8], offset: u64, large: bool) -> Vec<u8> {
        let n = self.sizes.len() as u32;
        // 1000 ticks per frame keeps every integer fps exact.
        let timescale = self.fps * 1000;
        let media_duration = n as u64 * 1000;
        let movie_duration = n as u64 * 1000 / self.fps as u64;
        let (w, h) = (self.width, self.height);

        let mvhd = full(b"mvhd", 0, 0, {
            let mut b = Vec::new();
            b.extend_from_slice(&[0; 8]); // creation, modification
            b.extend_from_slice(&1000u32.to_be_bytes());
            b.extend_from_slice(&(movie_duration as u32).to_be_bytes());
            b.extend_from_slice(&0x0001_0000u32.to_be_bytes()); // rate 1.0
            b.extend_from_slice(&0x0100u16.to_be_bytes()); // volume 1.0
            b.extend_from_slice(&[0; 10]);
            b.extend_from_slice(&MATRIX);
            b.extend_from_slice(&[0; 24]);
            b.extend_from_slice(&2u32.to_be_bytes()); // next track id
            b
        });
        let tkhd = full(b"tkhd", 0, 3, {
            let mut b = Vec::new();
            b.extend_from_slice(&[0; 8]);
            b.extend_from_slice(&1u32.to_be_bytes()); // track id
            b.extend_from_slice(&[0; 4]);
            b.extend_from_slice(&(movie_duration as u32).to_be_bytes());
            b.extend_from_slice(&[0; 8]);
            b.extend_from_slice(&[0; 8]); // layer, group, volume, reserved
            b.extend_from_slice(&MATRIX);
            b.extend_from_slice(&(w << 16).to_be_bytes());
            b.extend_from_slice(&(h << 16).to_be_bytes());
            b
        });
        let mdhd = full(b"mdhd", 0, 0, {
            let mut b = Vec::new();
            b.extend_from_slice(&[0; 8]);
            b.extend_from_slice(&timescale.to_be_bytes());
            b.extend_from_slice(&(media_duration as u32).to_be_bytes());
            b.extend_from_slice(&0x55c4u16.to_be_bytes()); // "und"
            b.extend_from_slice(&[0; 2]);
            b
        });
        let hdlr = full(b"hdlr", 0, 0, {
            let mut b = vec![0; 4];
            b.extend_from_slice(b"vide");
            b.extend_from_slice(&[0; 12]);
            b.extend_from_slice(b"VideoHandler\0");
            b
        });
        let vmhd = full(b"vmhd", 0, 1, vec![0; 8]);
        let dinf = bx(
            b"dinf",
            full(b"dref", 0, 0, {
                let mut b = 1u32.to_be_bytes().to_vec();
                b.extend(full(b"url ", 0, 1, Vec::new()));
                b
            }),
        );
        let avcc = bx(b"avcC", {
            let mut b = vec![1, sps[1], sps[2], sps[3], 0xff, 0xe1];
            b.extend_from_slice(&(sps.len() as u16).to_be_bytes());
            b.extend_from_slice(sps);
            b.push(1);
            b.extend_from_slice(&(pps.len() as u16).to_be_bytes());
            b.extend_from_slice(pps);
            if matches!(sps[1], 100 | 110 | 122 | 144) {
                // High profiles: 4:2:0, 8-bit, no SPS extensions.
                b.extend_from_slice(&[0xfd, 0xf8, 0xf8, 0]);
            }
            b
        });
        // BT.709 primaries, transfer and matrix, limited range.
        let colr = bx(b"colr", {
            let mut b = b"nclx".to_vec();
            b.extend_from_slice(&[0, 1, 0, 1, 0, 1, 0]);
            b
        });
        let pasp = bx(b"pasp", [1u32.to_be_bytes(), 1u32.to_be_bytes()].concat());
        let avc1 = bx(b"avc1", {
            let mut b = vec![0; 6];
            b.extend_from_slice(&1u16.to_be_bytes()); // data reference index
            b.extend_from_slice(&[0; 16]);
            b.extend_from_slice(&(w as u16).to_be_bytes());
            b.extend_from_slice(&(h as u16).to_be_bytes());
            b.extend_from_slice(&0x0048_0000u32.to_be_bytes());
            b.extend_from_slice(&0x0048_0000u32.to_be_bytes());
            b.extend_from_slice(&[0; 4]);
            b.extend_from_slice(&1u16.to_be_bytes()); // frames per sample
            let mut name = [0u8; 32];
            let label = b"Motion SDK H.264";
            name[0] = label.len() as u8;
            name[1..=label.len()].copy_from_slice(label);
            b.extend_from_slice(&name);
            b.extend_from_slice(&0x18u16.to_be_bytes()); // depth
            b.extend_from_slice(&(-1i16).to_be_bytes());
            b.extend(avcc);
            b.extend(colr);
            b.extend(pasp);
            b
        });
        let stsd = full(b"stsd", 0, 0, [1u32.to_be_bytes().to_vec(), avc1].concat());
        let stts = full(b"stts", 0, 0, {
            let mut b = 1u32.to_be_bytes().to_vec();
            b.extend_from_slice(&n.to_be_bytes());
            b.extend_from_slice(&1000u32.to_be_bytes());
            b
        });
        let stss = full(b"stss", 0, 0, {
            let mut b = (self.sync.len() as u32).to_be_bytes().to_vec();
            for s in &self.sync {
                b.extend_from_slice(&s.to_be_bytes());
            }
            b
        });
        let stsc = full(b"stsc", 0, 0, {
            let mut b = 1u32.to_be_bytes().to_vec();
            b.extend_from_slice(&1u32.to_be_bytes());
            b.extend_from_slice(&n.to_be_bytes());
            b.extend_from_slice(&1u32.to_be_bytes());
            b
        });
        let stsz = full(b"stsz", 0, 0, {
            let mut b = vec![0; 4];
            b.extend_from_slice(&n.to_be_bytes());
            for s in &self.sizes {
                b.extend_from_slice(&s.to_be_bytes());
            }
            b
        });
        let stco = if large {
            full(
                b"co64",
                0,
                0,
                [1u32.to_be_bytes().to_vec(), offset.to_be_bytes().to_vec()].concat(),
            )
        } else {
            full(
                b"stco",
                0,
                0,
                [1u32.to_be_bytes(), (offset as u32).to_be_bytes()].concat(),
            )
        };
        let stbl = bx(b"stbl", [stsd, stts, stss, stsc, stsz, stco].concat());
        let minf = bx(b"minf", [vmhd, dinf, stbl].concat());
        let mdia = bx(b"mdia", [mdhd, hdlr, minf].concat());
        let trak = bx(b"trak", [tkhd, mdia].concat());
        bx(b"moov", [mvhd, trak].concat())
    }
}

impl Drop for Mp4Muxer {
    fn drop(&mut self) {
        // Left behind only when `finish` was not reached (an error).
        let _ = std::fs::remove_file(&self.tmp_path);
    }
}

const MATRIX: [u8; 36] = {
    let mut m = [0u8; 36];
    m[1] = 1; // 0x00010000
    m[17] = 1; // 0x00010000
    m[32] = 0x40; // 0x40000000
    m
};

fn strip_start_code(nal: &[u8]) -> &[u8] {
    if let Some(rest) = nal.strip_prefix(&[0, 0, 0, 1]) {
        rest
    } else if let Some(rest) = nal.strip_prefix(&[0, 0, 1]) {
        rest
    } else {
        nal
    }
}

fn bx(kind: &[u8; 4], body: Vec<u8>) -> Vec<u8> {
    let mut b = Vec::with_capacity(body.len() + 8);
    b.extend_from_slice(&(body.len() as u32 + 8).to_be_bytes());
    b.extend_from_slice(kind);
    b.extend(body);
    b
}

fn full(kind: &[u8; 4], version: u8, flags: u32, body: Vec<u8>) -> Vec<u8> {
    let mut b = Vec::with_capacity(body.len() + 4);
    b.push(version);
    b.extend_from_slice(&flags.to_be_bytes()[1..]);
    b.extend(body);
    bx(kind, b)
}

/// Read the top-level and nested boxes of an MP4 (for tests and checks):
/// `(path, payload)` pairs like `("moov/trak/mdia/mdhd", ...)`.
pub fn boxes(data: &[u8]) -> Vec<(String, Vec<u8>)> {
    const CONTAINERS: [&[u8; 4]; 6] = [b"moov", b"trak", b"mdia", b"minf", b"stbl", b"dinf"];
    fn walk(data: &[u8], prefix: &str, out: &mut Vec<(String, Vec<u8>)>) {
        let mut i = 0;
        while i + 8 <= data.len() {
            let mut size = u32::from_be_bytes(data[i..i + 4].try_into().unwrap()) as usize;
            let kind: [u8; 4] = data[i + 4..i + 8].try_into().unwrap();
            let mut head = 8;
            if size == 1 && i + 16 <= data.len() {
                size = u64::from_be_bytes(data[i + 8..i + 16].try_into().unwrap()) as usize;
                head = 16;
            }
            if size < head || i + size > data.len() {
                break;
            }
            let name = String::from_utf8_lossy(&kind).into_owned();
            let path = if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            };
            let body = &data[i + head..i + size];
            out.push((path.clone(), body.to_vec()));
            if CONTAINERS.contains(&&kind) {
                walk(body, &path, out);
            }
            i += size;
        }
    }
    let mut out = Vec::new();
    walk(data, "", &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_a_parsable_fast_start_file() {
        let dir = std::env::temp_dir().join(format!("motion-mux-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.mp4");
        let mut m = Mp4Muxer::create(&path, 64, 32, 30).unwrap();
        let sps: &[u8] = &[0, 0, 0, 1, 0x67, 66, 0xc0, 30, 0xaa];
        let pps: &[u8] = &[0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80];
        m.push_frame([sps, pps, &[0, 0, 0, 1, 0x65, 1, 2, 3][..]])
            .unwrap();
        m.push_frame([&[0, 0, 1, 0x41, 9, 9][..]]).unwrap();
        m.push_frame([&[0, 0, 1, 0x41, 7][..]]).unwrap();
        let info = m.finish().unwrap();
        assert_eq!((info.frames, info.sync_frames), (3, 1));
        let data = std::fs::read(&path).unwrap();
        assert_eq!(data.len() as u64, info.bytes);
        let b = boxes(&data);
        let names: Vec<_> = b.iter().map(|(n, _)| n.as_str()).collect();
        let top: Vec<_> = names.iter().filter(|n| !n.contains('/')).collect();
        assert_eq!(top, [&"ftyp", &"moov", &"mdat"], "moov before mdat");
        let get = |n: &str| &b.iter().find(|(p, _)| p == n).unwrap().1;
        let stsz = get("moov/trak/mdia/minf/stbl/stsz");
        assert_eq!(u32::from_be_bytes(stsz[8..12].try_into().unwrap()), 3);
        let stco = get("moov/trak/mdia/minf/stbl/stco");
        let offset = u32::from_be_bytes(stco[8..12].try_into().unwrap()) as usize;
        // The chunk offset points at the first length-prefixed slice.
        assert_eq!(&data[offset..offset + 5], &[0, 0, 0, 4, 0x65]);
        let mdhd = get("moov/trak/mdia/mdhd");
        assert_eq!(u32::from_be_bytes(mdhd[12..16].try_into().unwrap()), 30_000);
        assert_eq!(u32::from_be_bytes(mdhd[16..20].try_into().unwrap()), 3_000);
        assert!(!dir.join("t.mp4.mdat.tmp").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
