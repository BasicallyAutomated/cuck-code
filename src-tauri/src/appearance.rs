//! Native window background before the first paint.
//!
//! The window starts hidden and the frontend reveals it after its first committed render, so normally
//! the web content paints first. The native background still shows during resizes and on the 3 s
//! failsafe reveal (lib.rs), so it must match the brand surface of the OS theme instead of the platform
//! default white.
//!
//! The colors come from `src-tauri/brand.gen.json`, generated from `brand/brand.config.ts` by
//! `pnpm brand:sync` (`color.bg` per scheme). It is compiled in: no file I/O at startup, and a brand
//! change rebuilds the crate because `include_str!` tracks the file.

use serde::Deserialize;
use tauri::{Theme, window::Color};

const BRAND_GEN_JSON: &str = include_str!("../brand.gen.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrandGen {
    background_color: SchemeColors,
}

#[derive(Deserialize)]
struct SchemeColors {
    light: String,
    dark: String,
}

/// The brand's window background for each color scheme.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Backgrounds {
    light: Color,
    dark: Color,
}

impl Backgrounds {
    /// Parses the compiled-in `brand.gen.json` (`#rgb`, `#rrggbb` or `#rrggbbaa`).
    ///
    /// # Errors
    /// When the generated file is malformed — a unit test makes that a build-time failure in CI.
    pub fn from_brand() -> Result<Self, String> {
        Self::parse(BRAND_GEN_JSON)
    }

    fn parse(json: &str) -> Result<Self, String> {
        let generated: BrandGen = serde_json::from_str(json).map_err(|error| error.to_string())?;
        let colors = generated.background_color;
        Ok(Self {
            light: colors.light.parse()?,
            dark: colors.dark.parse()?,
        })
    }

    /// The background for a resolved theme (Tauri reports Light when the OS gives no preference).
    #[must_use]
    pub fn for_theme(self, theme: Theme) -> Color {
        match theme {
            Theme::Dark => self.dark,
            _ => self.light,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_generated_brand_file_parses_into_two_opaque_colors() {
        let backgrounds = Backgrounds::from_brand().expect("src-tauri/brand.gen.json must parse");
        for color in [backgrounds.light, backgrounds.dark] {
            assert_eq!(
                color.3, 255,
                "window backgrounds must be opaque (WebView2 ignores alpha)"
            );
        }
        assert_ne!(
            backgrounds.light, backgrounds.dark,
            "light and dark backgrounds should differ"
        );
    }

    #[test]
    fn picks_the_color_of_the_resolved_theme() {
        // Arbitrary fixture colors (not the brand's), so the brand audit never sees them here.
        let backgrounds =
            Backgrounds::parse(r##"{"backgroundColor":{"light":"#123456","dark":"#654321"}}"##).expect("valid");
        assert_eq!(backgrounds.for_theme(Theme::Light), Color(0x12, 0x34, 0x56, 0xff));
        assert_eq!(backgrounds.for_theme(Theme::Dark), Color(0x65, 0x43, 0x21, 0xff));
    }

    #[test]
    fn rejects_malformed_colors() {
        assert!(Backgrounds::parse(r##"{"backgroundColor":{"light":"white","dark":"#000"}}"##).is_err());
        assert!(Backgrounds::parse(r##"{"backgroundColor":{"light":"#123456"}}"##).is_err());
    }
}
