//! The built-in H.264 path end to end: encode synthetic frames, check the
//! container, decode them back with OpenH264 and compare.
#![cfg(feature = "openh264")]

use motion_sdk_export::mp4::h264::OpenH264Sink;
use motion_sdk_export::mp4::{boxes, yuv};
use motion_sdk_export::FrameSink;
use motion_sdk_render::Image;
use motion_sdk_spec::Quality;

fn frame(w: u32, h: u32, i: u32) -> Image {
    let mut data = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let d = (x as i32 - (20 + i as i32 * 4)).pow(2) + (y as i32 - 64).pow(2);
            let disc = d < 600;
            data.extend_from_slice(&if disc {
                [255, 46, 196, 255]
            } else {
                [(x * 255 / w) as u8, 20, (y * 255 / h) as u8, 255]
            });
        }
    }
    Image {
        width: w,
        height: h,
        data,
    }
}

fn u32_at(b: &[u8], i: usize) -> u32 {
    u32::from_be_bytes(b[i..i + 4].try_into().unwrap())
}

#[test]
fn encodes_decodable_mp4() {
    let dir = std::env::temp_dir().join(format!("motion-h264-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("t.mp4");
    let (w, h, n) = (192u32, 128u32, 24u32);
    let frames: Vec<Image> = (0..n).map(|i| frame(w, h, i)).collect();
    let mut sink: Box<dyn FrameSink> =
        Box::new(OpenH264Sink::create(&path, w, h, 24, Quality::High).unwrap());
    for f in &frames {
        sink.push(f).unwrap();
    }
    sink.finish().unwrap();

    let data = std::fs::read(&path).unwrap();
    let b = boxes(&data);
    let get = |n: &str| {
        b.iter()
            .find(|(p, _)| p == n)
            .map(|(_, d)| d.clone())
            .unwrap()
    };
    let stsz = get("moov/trak/mdia/minf/stbl/stsz");
    assert_eq!(u32_at(&stsz, 8), n, "one sample per frame");
    let stss = get("moov/trak/mdia/minf/stbl/stss");
    assert_eq!(u32_at(&stss, 8), 1, "first frame is a keyframe");
    let stco = get("moov/trak/mdia/minf/stbl/stco");
    let mut offset = u32_at(&stco, 8) as usize;

    // avcC parameter sets + length-prefixed samples -> Annex B for the decoder.
    let stsd = get("moov/trak/mdia/minf/stbl/stsd");
    let avcc_at = stsd.windows(4).position(|w| w == b"avcC").unwrap() + 4;
    let avcc = &stsd[avcc_at..];
    let sps_len = u16::from_be_bytes([avcc[6], avcc[7]]) as usize;
    let sps = &avcc[8..8 + sps_len];
    let pps_len = u16::from_be_bytes([avcc[9 + sps_len], avcc[10 + sps_len]]) as usize;
    let pps = &avcc[11 + sps_len..11 + sps_len + pps_len];
    let mut decoder = openh264::decoder::Decoder::new().unwrap();
    let mut stream = Vec::new();
    for ps in [sps, pps] {
        stream.extend_from_slice(&[0, 0, 0, 1]);
        stream.extend_from_slice(ps);
    }
    let mut decoded = 0;
    for s in 0..n as usize {
        let size = u32_at(&stsz, 12 + s * 4) as usize;
        let sample = &data[offset..offset + size];
        offset += size;
        let mut i = 0;
        while i < sample.len() {
            let len = u32_at(sample, i) as usize;
            stream.extend_from_slice(&[0, 0, 0, 1]);
            stream.extend_from_slice(&sample[i + 4..i + 4 + len]);
            i += 4 + len;
        }
        if let Some(pic) = decoder.decode(&stream).unwrap() {
            use openh264::formats::YUVSource;
            let (sy, su, sv) = pic.strides();
            let (py, pu, pv) = (pic.y(), pic.u(), pic.v());
            let src = &frames[decoded].data;
            let mut se = 0.0f64;
            for y in 0..h as usize {
                for x in 0..w as usize {
                    let c = (y / 2, x / 2);
                    let rgb = yuv::to_rgb(py[y * sy + x], pu[c.0 * su + c.1], pv[c.0 * sv + c.1]);
                    let s = &src[(y * w as usize + x) * 4..][..3];
                    for k in 0..3 {
                        se += (rgb[k] as f64 - s[k] as f64).powi(2);
                    }
                }
            }
            let psnr = 10.0 * (255.0f64.powi(2) / (se / (w * h * 3) as f64)).log10();
            assert!(psnr > 30.0, "frame {decoded}: PSNR {psnr:.1} dB");
            decoded += 1;
        }
        stream.clear();
    }
    assert!(decoded >= n as usize - 2, "decoded {decoded} of {n}");
    std::fs::remove_dir_all(&dir).unwrap();
    // The helper agrees with what the decoder considers black.
    assert_eq!(yuv::to_rgb(16, 128, 128), [0, 0, 0]);
}
