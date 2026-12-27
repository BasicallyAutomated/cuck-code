//! Bytes ⇄ text the way the protocol defines it (`packages/tool-host/src/lib/text.ts`): UTF-8 (BOM kept), UTF-16
//! with a BOM, binary when a NUL shows in the first 8 KiB or the bytes do not decode; `\n` inside, the file's own
//! line ending outside. Plus the streaming UTF-8 decoder for command output and the SHA-256 etag.

use std::fmt::Write as _;

use base64::Engine as _;
use sha2::{Digest, Sha256};

/// How far binary detection looks for a NUL byte.
pub const BINARY_SNIFF_BYTES: usize = 8_192;

const UTF8_BOM: [u8; 3] = [0xef, 0xbb, 0xbf];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Encoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
}

impl Encoding {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Utf8 => "utf-8",
            Self::Utf8Bom => "utf-8-bom",
            Self::Utf16Le => "utf-16le",
            Self::Utf16Be => "utf-16be",
        }
    }

    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "utf-8" => Self::Utf8,
            "utf-8-bom" => Self::Utf8Bom,
            "utf-16le" => Self::Utf16Le,
            "utf-16be" => Self::Utf16Be,
            _ => return None,
        })
    }
}

/// What a file uses: `mixed` when both occur, `none` when it has no line break.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DetectedLineEnding {
    Lf,
    Crlf,
    Mixed,
    None,
}

impl DetectedLineEnding {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Lf => "lf",
            Self::Crlf => "crlf",
            Self::Mixed => "mixed",
            Self::None => "none",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedText {
    /// With `\n` line endings.
    pub text: String,
    pub encoding: Encoding,
    pub line_ending: DetectedLineEnding,
}

#[must_use]
pub fn detect_line_ending(text: &str) -> DetectedLineEnding {
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count() - crlf;
    match (crlf, lf) {
        (0, 0) => DetectedLineEnding::None,
        (c, l) if c > 0 && l > 0 => DetectedLineEnding::Mixed,
        (c, _) if c > 0 => DetectedLineEnding::Crlf,
        _ => DetectedLineEnding::Lf,
    }
}

fn decode_utf16(bytes: &[u8], little_endian: bool) -> Option<String> {
    let (pairs, rest) = bytes.as_chunks::<2>();
    if !rest.is_empty() {
        return None;
    }
    let units: Vec<u16> = pairs
        .iter()
        .map(|pair| {
            if little_endian {
                u16::from_le_bytes(*pair)
            } else {
                u16::from_be_bytes(*pair)
            }
        })
        .collect();
    String::from_utf16(&units).ok()
}

/// Decodes a file's bytes; `None` means binary.
#[must_use]
pub fn decode_text(bytes: &[u8]) -> Option<DecodedText> {
    let (encoding, body) = if bytes.starts_with(&[0xff, 0xfe]) {
        (Encoding::Utf16Le, &bytes[2..])
    } else if bytes.starts_with(&[0xfe, 0xff]) {
        (Encoding::Utf16Be, &bytes[2..])
    } else if bytes.starts_with(&UTF8_BOM) {
        (Encoding::Utf8Bom, &bytes[3..])
    } else {
        (Encoding::Utf8, bytes)
    };
    let text = match encoding {
        Encoding::Utf8 | Encoding::Utf8Bom => {
            if body[..body.len().min(BINARY_SNIFF_BYTES)].contains(&0) {
                return None;
            }
            std::str::from_utf8(body).ok()?.to_owned()
        }
        Encoding::Utf16Le | Encoding::Utf16Be => {
            let text = decode_utf16(body, encoding == Encoding::Utf16Le)?;
            // The first 8 KiB of UTF-16 code units, as the reference counts them.
            if text.encode_utf16().take(BINARY_SNIFF_BYTES).any(|unit| unit == 0) {
                return None;
            }
            text
        }
    };
    let line_ending = detect_line_ending(&text);
    Some(DecodedText {
        text: text.replace("\r\n", "\n"),
        encoding,
        line_ending,
    })
}

#[must_use]
pub fn is_binary(bytes: &[u8]) -> bool {
    decode_text(bytes).is_none()
}

/// Text with `\n` line endings → the file's bytes.
#[must_use]
pub fn encode_text(text: &str, encoding: Encoding, crlf: bool) -> Vec<u8> {
    let body = if crlf {
        text.replace("\r\n", "\n").replace('\n', "\r\n")
    } else {
        text.replace("\r\n", "\n")
    };
    match encoding {
        Encoding::Utf8 => body.into_bytes(),
        Encoding::Utf8Bom => {
            let mut out = UTF8_BOM.to_vec();
            out.extend_from_slice(body.as_bytes());
            out
        }
        Encoding::Utf16Le | Encoding::Utf16Be => {
            let little = encoding == Encoding::Utf16Le;
            let mut out = Vec::with_capacity(2 + body.len() * 2);
            for unit in std::iter::once(0xfeff_u16).chain(body.encode_utf16()) {
                out.extend_from_slice(&if little { unit.to_le_bytes() } else { unit.to_be_bytes() });
            }
            out
        }
    }
}

/// The ending to write back: the file's own when it has one, else `fallback_crlf`. Answers "crlf?".
#[must_use]
pub fn keep_crlf(detected: Option<DetectedLineEnding>, fallback_crlf: bool) -> bool {
    match detected {
        Some(DetectedLineEnding::Crlf) => true,
        Some(DetectedLineEnding::Lf) => false,
        _ => fallback_crlf,
    }
}

/// Lines of `\n` text: an empty text has none; a final `\n` does not start another line.
#[must_use]
pub fn split_lines(text: &str) -> Vec<&str> {
    if text.is_empty() {
        return Vec::new();
    }
    let mut lines: Vec<&str> = text.split('\n').collect();
    if lines.last() == Some(&"") {
        lines.pop();
    }
    lines
}

#[must_use]
pub fn to_base64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// `sha256:<hex>` of the raw bytes.
#[must_use]
pub fn etag_of(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(7 + 64);
    out.push_str("sha256:");
    for byte in digest {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

/// Length in UTF-16 code units (what JavaScript strings, LSP columns and the reference's limits count).
#[must_use]
pub fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The first `max` UTF-16 code units of `text` (never splitting a character).
#[must_use]
pub fn utf16_prefix(text: &str, max: usize) -> &str {
    let mut units = 0;
    for (index, char) in text.char_indices() {
        units += char.len_utf16();
        if units > max {
            return &text[..index];
        }
    }
    text
}

/// The last `max` UTF-16 code units of `text` (never splitting a character).
#[must_use]
pub fn utf16_suffix(text: &str, max: usize) -> &str {
    let mut units = 0;
    for (index, char) in text.char_indices().rev() {
        units += char.len_utf16();
        if units > max {
            return &text[index + char.len_utf8()..];
        }
    }
    text
}

/// Decodes command output leniently (invalid bytes → U+FFFD), keeping a multi-byte character split across chunks.
#[derive(Debug, Default)]
pub struct StreamDecoder {
    pending: Vec<u8>,
}

impl StreamDecoder {
    pub fn write(&mut self, chunk: &[u8]) -> String {
        self.pending.extend_from_slice(chunk);
        let mut out = String::new();
        let mut start = 0;
        loop {
            match std::str::from_utf8(&self.pending[start..]) {
                Ok(valid) => {
                    out.push_str(valid);
                    start = self.pending.len();
                    break;
                }
                Err(error) => {
                    let valid_end = start + error.valid_up_to();
                    out.push_str(std::str::from_utf8(&self.pending[start..valid_end]).unwrap_or_default());
                    let Some(bad) = error.error_len() else {
                        // An incomplete character at the end: keep it for the next chunk.
                        start = valid_end;
                        break;
                    };
                    out.push('\u{fffd}');
                    start = valid_end + bad;
                }
            }
        }
        self.pending.drain(..start);
        out
    }

    pub fn end(&mut self) -> String {
        if self.pending.is_empty() {
            return String::new();
        }
        self.pending.clear();
        "\u{fffd}".to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_like_the_reference() {
        let crlf = decode_text(b"one\r\ntwo\r\n").unwrap();
        assert_eq!(crlf.text, "one\ntwo\n");
        assert_eq!(crlf.line_ending, DetectedLineEnding::Crlf);
        let bom = decode_text(b"\xef\xbb\xbfwith bom\n").unwrap();
        assert_eq!((bom.text.as_str(), bom.encoding), ("with bom\n", Encoding::Utf8Bom));
        assert!(decode_text(&[0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]).is_none());
        assert!(decode_text(&[0xff, 0xfe, b'h', 0, b'i', 0]).is_some_and(|text| text.text == "hi"));
        assert!(decode_text(&[0xc3]).is_none());
        assert_eq!(decode_text(b"").unwrap().line_ending, DetectedLineEnding::None);
        assert_eq!(decode_text(b"a\nb\r\n").unwrap().line_ending, DetectedLineEnding::Mixed);
    }

    #[test]
    fn encodes_with_the_file_line_ending() {
        assert_eq!(encode_text("a\nb\n", Encoding::Utf8, true), b"a\r\nb\r\n");
        assert_eq!(encode_text("a\r\nb", Encoding::Utf8, false), b"a\nb");
        assert_eq!(encode_text("x", Encoding::Utf8Bom, false), b"\xef\xbb\xbfx");
        assert_eq!(encode_text("h", Encoding::Utf16Le, false), vec![0xff, 0xfe, b'h', 0]);
    }

    #[test]
    fn splits_lines_and_hashes() {
        assert_eq!(split_lines(""), Vec::<&str>::new());
        assert_eq!(split_lines("a\n"), vec!["a"]);
        assert_eq!(split_lines("a\n\nb"), vec!["a", "", "b"]);
        assert_eq!(
            etag_of(b"abc"),
            "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn streams_utf8_across_chunks() {
        let mut decoder = StreamDecoder::default();
        let euro = "€".as_bytes();
        assert_eq!(decoder.write(&euro[..1]), "");
        assert_eq!(decoder.write(&euro[1..]), "€");
        assert_eq!(decoder.write(&[b'a', 0xff, b'b']), "a\u{fffd}b");
        assert_eq!(decoder.write(&euro[..2]), "");
        assert_eq!(decoder.end(), "\u{fffd}");
    }

    #[test]
    fn utf16_cuts_never_split_characters() {
        assert_eq!(utf16_prefix("ab😀c", 3), "ab");
        assert_eq!(utf16_prefix("ab😀c", 4), "ab😀");
        assert_eq!(utf16_suffix("ab😀c", 2), "c");
        assert_eq!(utf16_suffix("ab😀c", 3), "😀c");
        assert_eq!(utf16_len("😀"), 2);
    }
}
