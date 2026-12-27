//! `fs.readImage` support (the Node host's `host/image.ts`): PNG, JPEG, GIF and WebP by their magic bytes, with the
//! pixel size read from the header, and (ledger A2.15) scaling with the `image` crate: a longer edge than the caller's
//! `maxEdge` is scaled down (never up), keeping the aspect ratio, and re-encoded (PNG stays PNG, JPEG stays JPEG at a
//! fixed quality, GIF and WebP become PNG). Decoding is bounded BEFORE it starts: the header's size is checked against
//! [`MAX_DECODE_PIXELS`] and the decoder gets the same limit, so a decompression bomb is refused, not expanded.

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ImageDecoder, ImageFormat, ImageReader, Limits};

/// The most pixels an image may claim in its header (100 million: a 10 000 x 10 000 picture). Over it, nothing is
/// decoded.
pub const MAX_DECODE_PIXELS: u64 = 100_000_000;
/// The JPEG quality every re-encode uses (the Node host's sharp call uses the same number).
pub const JPEG_QUALITY: u8 = 85;

pub struct ImageInfo {
    pub media_type: &'static str,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

fn u16be(b: &[u8], i: usize) -> u32 {
    (u32::from(b[i]) << 8) | u32::from(b[i + 1])
}
fn u16le(b: &[u8], i: usize) -> u32 {
    u32::from(b[i]) | (u32::from(b[i + 1]) << 8)
}
fn u32be(b: &[u8], i: usize) -> u32 {
    (u32::from(b[i]) << 24) | (u32::from(b[i + 1]) << 16) | (u32::from(b[i + 2]) << 8) | u32::from(b[i + 3])
}

fn jpeg_size(b: &[u8]) -> Option<(u32, u32)> {
    let mut i = 2;
    while i + 9 < b.len() {
        if b[i] != 0xff {
            i += 1;
            continue;
        }
        let marker = b[i + 1];
        if marker == 0xff {
            i += 1;
            continue;
        }
        if marker == 0xd8 || (0xd0..=0xd7).contains(&marker) || marker == 0x01 {
            i += 2;
            continue;
        }
        let length = u16be(b, i + 2) as usize;
        let sof = (0xc0..=0xcf).contains(&marker) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc;
        if sof {
            return Some((u16be(b, i + 7), u16be(b, i + 5)));
        }
        i += 2 + length;
    }
    None
}

fn webp_size(b: &[u8]) -> Option<(u32, u32)> {
    match &b[12..16] {
        b"VP8X" => {
            let w = 1 + (u32::from(b[24]) | (u32::from(b[25]) << 8) | (u32::from(b[26]) << 16));
            let h = 1 + (u32::from(b[27]) | (u32::from(b[28]) << 8) | (u32::from(b[29]) << 16));
            Some((w, h))
        }
        b"VP8 " => Some((u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff)),
        b"VP8L" => {
            let bits = u32::from(b[21]) | (u32::from(b[22]) << 8) | (u32::from(b[23]) << 16) | (u32::from(b[24]) << 24);
            Some(((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1))
        }
        _ => None,
    }
}

/// The image's type and size, or `None` when the bytes are none of the four.
#[must_use]
pub fn sniff(b: &[u8]) -> Option<ImageInfo> {
    if b.len() >= 24 && b[0] == 0x89 && &b[1..4] == b"PNG" {
        return Some(ImageInfo {
            media_type: "image/png",
            width: Some(u32be(b, 16)),
            height: Some(u32be(b, 20)),
        });
    }
    if b.len() >= 4 && b[0] == 0xff && b[1] == 0xd8 {
        let size = jpeg_size(b);
        return Some(ImageInfo {
            media_type: "image/jpeg",
            width: size.map(|s| s.0),
            height: size.map(|s| s.1),
        });
    }
    if b.len() >= 10 && (&b[0..6] == b"GIF87a" || &b[0..6] == b"GIF89a") {
        return Some(ImageInfo {
            media_type: "image/gif",
            width: Some(u16le(b, 6)),
            height: Some(u16le(b, 8)),
        });
    }
    if b.len() >= 30 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        let size = webp_size(b);
        return Some(ImageInfo {
            media_type: "image/webp",
            width: size.map(|s| s.0),
            height: size.map(|s| s.1),
        });
    }
    None
}

/// A scaled and re-encoded image.
pub struct Scaled {
    pub bytes: Vec<u8>,
    pub media_type: &'static str,
    pub width: u32,
    pub height: u32,
}

/// Why an image could not be scaled.
#[derive(Debug, PartialEq, Eq)]
pub enum ScaleError {
    /// The bytes did not decode (corrupt, truncated, or a format the decoder refuses).
    Undecodable,
    /// The image claims more pixels than [`MAX_DECODE_PIXELS`].
    TooManyPixels,
}

/// The size that fits `width` x `height` inside `edge` x `edge` with the aspect ratio kept, and never larger than the
/// original (`edge` at or above the longer side answers the original size).
#[must_use]
pub fn target_size(width: u32, height: u32, edge: u32) -> (u32, u32) {
    let longest = width.max(height);
    if edge == 0 || longest <= edge {
        return (width, height);
    }
    let scale =
        |side: u32| ((u64::from(side) * u64::from(edge) + u64::from(longest) / 2) / u64::from(longest)).max(1) as u32;
    (scale(width), scale(height))
}

fn format_of(media_type: &str) -> Option<ImageFormat> {
    match media_type {
        "image/png" => Some(ImageFormat::Png),
        "image/jpeg" => Some(ImageFormat::Jpeg),
        "image/gif" => Some(ImageFormat::Gif),
        "image/webp" => Some(ImageFormat::WebP),
        _ => None,
    }
}

/// Decodes (bounded), scales the longer edge down to at most `max_edge`, and re-encodes. Never scales up: an image
/// already within `max_edge` is only re-encoded.
///
/// # Errors
/// [`ScaleError::TooManyPixels`] before any decoding when the header claims more than [`MAX_DECODE_PIXELS`] (the
/// decoder is given the same limit, for a header that lies), [`ScaleError::Undecodable`] otherwise.
pub fn scale(bytes: &[u8], media_type: &str, max_edge: u32) -> Result<Scaled, ScaleError> {
    let format = format_of(media_type).ok_or(ScaleError::Undecodable)?;
    if let Some(info) = sniff(bytes)
        && let (Some(w), Some(h)) = (info.width, info.height)
        && u64::from(w) * u64::from(h) > MAX_DECODE_PIXELS
    {
        return Err(ScaleError::TooManyPixels);
    }
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = Limits::default();
    // 100 MP at 4 bytes a pixel is 400 MB of pixels; the allocation cap leaves room for one resized copy.
    limits.max_image_width = Some(16_384);
    limits.max_image_height = Some(16_384);
    limits.max_alloc = Some(MAX_DECODE_PIXELS * 5);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|_| ScaleError::Undecodable)?;
    let (dw, dh) = decoder.dimensions();
    if u64::from(dw) * u64::from(dh) > MAX_DECODE_PIXELS {
        return Err(ScaleError::TooManyPixels);
    }
    let orientation = decoder.orientation().map_err(|_| ScaleError::Undecodable)?;
    let mut picture = image::DynamicImage::from_decoder(decoder).map_err(|_| ScaleError::Undecodable)?;
    picture.apply_orientation(orientation);
    let (width, height) = target_size(picture.width(), picture.height(), max_edge);
    if (width, height) != (picture.width(), picture.height()) {
        picture = picture.resize_exact(width, height, FilterType::Triangle);
    }
    let mut out = Vec::new();
    let media_type = if format == ImageFormat::Jpeg {
        let rgb = picture.to_rgb8();
        JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY)
            .encode_image(&rgb)
            .map_err(|_| ScaleError::Undecodable)?;
        "image/jpeg"
    } else {
        picture
            .write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
            .map_err(|_| ScaleError::Undecodable)?;
        "image/png"
    };
    Ok(Scaled {
        bytes: out,
        media_type,
        width: picture.width(),
        height: picture.height(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_png_header_and_refuses_text() {
        let mut png = vec![
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R',
        ];
        png.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 2]);
        let info = sniff(&png).unwrap();
        assert_eq!(
            (info.media_type, info.width, info.height),
            ("image/png", Some(1), Some(2))
        );
        assert!(sniff(b"# Hello\n").is_none());
    }

    #[test]
    fn target_size_keeps_the_aspect_and_never_grows() {
        assert_eq!(target_size(4000, 3000, 1024), (1024, 768));
        assert_eq!(target_size(3000, 4000, 1024), (768, 1024));
        assert_eq!(target_size(800, 600, 1024), (800, 600));
        assert_eq!(target_size(800, 600, 800), (800, 600));
        assert_eq!(target_size(10_000, 1, 16), (16, 1));
    }

    fn solid_png(width: u32, height: u32) -> Vec<u8> {
        let picture = image::RgbImage::from_pixel(width, height, image::Rgb([200, 30, 30]));
        let mut out = Vec::new();
        picture.write_to(&mut Cursor::new(&mut out), ImageFormat::Png).unwrap();
        out
    }

    #[test]
    fn scales_a_png_down_and_keeps_it_a_png() {
        let source = solid_png(400, 300);
        let scaled = scale(&source, "image/png", 100).unwrap();
        assert_eq!((scaled.media_type, scaled.width, scaled.height), ("image/png", 100, 75));
        let info = sniff(&scaled.bytes).unwrap();
        assert_eq!(
            (info.media_type, info.width, info.height),
            ("image/png", Some(100), Some(75))
        );
    }

    #[test]
    fn a_jpeg_stays_a_jpeg_and_a_gif_becomes_a_png() {
        let picture = image::RgbImage::from_pixel(200, 100, image::Rgb([10, 120, 200]));
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, 90)
            .encode_image(&picture)
            .unwrap();
        let scaled = scale(&jpeg, "image/jpeg", 50).unwrap();
        assert_eq!((scaled.media_type, scaled.width, scaled.height), ("image/jpeg", 50, 25));
        assert_eq!(&scaled.bytes[0..2], &[0xff, 0xd8]);

        let mut gif = Vec::new();
        picture.write_to(&mut Cursor::new(&mut gif), ImageFormat::Gif).unwrap();
        let scaled = scale(&gif, "image/gif", 100).unwrap();
        assert_eq!((scaled.media_type, scaled.width, scaled.height), ("image/png", 100, 50));
    }

    #[test]
    fn never_scales_up() {
        let scaled = scale(&solid_png(40, 30), "image/png", 1000).unwrap();
        assert_eq!((scaled.width, scaled.height), (40, 30));
    }

    #[test]
    fn a_decompression_bomb_is_refused_before_decoding() {
        // A PNG header claiming 60 000 x 60 000 (3.6 billion pixels) followed by nothing.
        let mut png = vec![
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R',
        ];
        png.extend_from_slice(&60_000u32.to_be_bytes());
        png.extend_from_slice(&60_000u32.to_be_bytes());
        png.extend_from_slice(&[8, 2, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(scale(&png, "image/png", 100).err(), Some(ScaleError::TooManyPixels));
    }

    #[test]
    fn garbage_is_undecodable() {
        let mut png = solid_png(10, 10);
        png.truncate(40);
        assert_eq!(scale(&png, "image/png", 5).err(), Some(ScaleError::Undecodable));
    }
}
