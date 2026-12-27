//! Which folders a device may NEVER use as a local-input source: the Rust mirror, rule for rule, of
//! `packages/tool-host/src/protocol/input-sources.ts` (hub-linked workers, 2026-11-21). Pure: no I/O. The
//! built-in worker (this crate inside the `AutoHUB` agent) has no CLI, so its sources are set from the server and
//! arrive in `tree.create` (`TreeCreateMessage.source`); a server (or anyone holding it) must not be able to point a
//! source at a system or credential folder and have it linked into a tree an agent then reads. The device refuses such
//! a source whatever the server checked, on the path as sent AND on its real path (`crate::worker::tree_inputs`).
//!
//! The rules, on the path as written (`.` and `..` resolved, repeated and trailing separators dropped):
//!
//!  - `malformed`: empty, longer than [`INPUT_SOURCE_MAX_CHARS`] (UTF-16 units, as the TypeScript `length`), a NUL,
//!    a Windows device path (`\\.\…`)
//!  - `not-absolute`: a relative path (`~` is not expanded)
//!  - `root`: a filesystem root (`/`, `C:\`)
//!  - `system`: POSIX `/etc`, `/root`, `/var/lib`, `/proc`, `/sys`, `/dev`, `/boot`, macOS `/System`, `/private/etc`,
//!    `/private/var/root`, and below; Windows any drive's `\Windows` and `\Program Files*` and below
//!  - `credentials`: a `.ssh`, `.gnupg`, `.aws`, `.kube` or `.docker` segment anywhere
//!  - `keyring`: keyring and secret-store folders and below
//!  - `browser-profile`: browser profile roots and below
//!  - `worker-data`: one of the worker's own data folders (`own_data_dirs`) or below
//!
//! The shared table `packages/tool-host/src/protocol/input-sources.cases.json` is run by both sides' tests.

/// How a path is read: Windows (`\` or `/`, drives, UNC, case-insensitive), macOS (case-insensitive) or POSIX.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InputSourcePlatform {
    Linux,
    Macos,
    Windows,
}

impl InputSourcePlatform {
    /// This build's platform (anything that is not macOS or Windows reads as Linux, like the TypeScript check).
    #[must_use]
    pub const fn current() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::Macos
        } else {
            Self::Linux
        }
    }

    /// The wire name (`linux` / `macos` / `windows`); `None` for any other.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "linux" => Some(Self::Linux),
            "macos" => Some(Self::Macos),
            "windows" => Some(Self::Windows),
            _ => None,
        }
    }
}

/// Why a path is refused (`INPUT_SOURCE_REFUSALS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InputSourceRefusal {
    Malformed,
    NotAbsolute,
    Root,
    System,
    Credentials,
    Keyring,
    BrowserProfile,
    WorkerData,
}

impl InputSourceRefusal {
    /// The TypeScript name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Malformed => "malformed",
            Self::NotAbsolute => "not-absolute",
            Self::Root => "root",
            Self::System => "system",
            Self::Credentials => "credentials",
            Self::Keyring => "keyring",
            Self::BrowserProfile => "browser-profile",
            Self::WorkerData => "worker-data",
        }
    }
}

/// The longest source path accepted.
pub const INPUT_SOURCE_MAX_CHARS: usize = 1024;

struct Parsed {
    /// `""` for POSIX `/`, `c:` for a drive, `//host/share` for UNC (lower-cased on Windows).
    root: String,
    segments: Vec<String>,
}

enum Parse {
    Ok(Parsed),
    NotAbsolute,
    Malformed,
}

fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    (text.len() >= prefix.len() && text[..prefix.len()].eq_ignore_ascii_case(prefix)).then(|| &text[prefix.len()..])
}

fn parse(path: &str, platform: InputSourcePlatform) -> Parse {
    if path.is_empty() || path.encode_utf16().count() > INPUT_SOURCE_MAX_CHARS || path.contains('\0') {
        return Parse::Malformed;
    }
    let root: String;
    let rest: String;
    // Segments an administrative share stands for (`\\host\ADMIN$` is the system folder): never popped by `..`.
    let mut fixed: Vec<String> = Vec::new();
    if platform == InputSourcePlatform::Windows {
        let mut text = path.replace('\\', "/");
        if text.starts_with("//./") {
            return Parse::Malformed;
        }
        if let Some(unc) = strip_prefix_ci(&text, "//?/unc/") {
            text = format!("//{unc}");
        } else if let Some(long) = text.strip_prefix("//?/") {
            text = long.to_owned();
        }
        let bytes = text.as_bytes();
        if bytes.len() >= 2
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && (bytes.len() == 2 || bytes[2] == b'/')
        {
            root = text[..2].to_owned();
            rest = text[2..].to_owned();
        } else if let Some(after) = text.strip_prefix("//") {
            let mut parts = after.splitn(3, '/');
            let host = parts.next().unwrap_or("");
            let share = parts.next().unwrap_or("");
            if host.is_empty() || share.is_empty() {
                return Parse::NotAbsolute;
            }
            if let Some((drive, under)) = admin_share(share) {
                root = drive;
                fixed = under;
            } else {
                root = format!("//{host}/{share}");
            }
            rest = parts.next().map(|tail| format!("/{tail}")).unwrap_or_default();
        } else {
            return Parse::NotAbsolute;
        }
    } else {
        if !path.starts_with('/') {
            return Parse::NotAbsolute;
        }
        root = String::new();
        rest = path.to_owned();
    }
    let mut segments: Vec<String> = Vec::new();
    for part in rest.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                segments.pop();
            }
            other => segments.push(other.to_owned()),
        }
    }
    let root = if platform == InputSourcePlatform::Windows {
        root.to_lowercase()
    } else {
        root
    };
    fixed.extend(segments);
    Parse::Ok(Parsed { root, segments: fixed })
}

/// A Windows administrative share read as the folder it is (review F2): `\\localhost\C$\…`, `\\127.0.0.1\C$\…`
/// or the machine's own name reach the local drive as `C:\…`, so the drive's rules apply, on any host (a NAS never
/// offers `C$`; a share someone made hidden, `games$`, is not one of these). `ADMIN$` and `PRINT$` are the system
/// folder. The drive and the segments it stands for, or `None`.
fn admin_share(share: &str) -> Option<(String, Vec<String>)> {
    let lower = share.to_lowercase();
    let bytes = lower.as_bytes();
    if bytes.len() == 2 && bytes[0].is_ascii_lowercase() && bytes[1] == b'$' {
        return Some((format!("{}:", bytes[0] as char), Vec::new()));
    }
    (lower == "admin$" || lower == "print$").then(|| ("c:".to_owned(), vec!["Windows".to_owned()]))
}

fn fold(segment: &str) -> String {
    segment.to_lowercase()
}

fn starts_with(segments: &[String], prefix: &[&str], insensitive: bool) -> bool {
    prefix.len() <= segments.len()
        && prefix.iter().zip(segments).all(|(want, own)| {
            if insensitive {
                fold(own) == fold(want)
            } else {
                own == want
            }
        })
}

fn starts_with_owned(segments: &[String], prefix: &[String], insensitive: bool) -> bool {
    let prefix: Vec<&str> = prefix.iter().map(String::as_str).collect();
    starts_with(segments, &prefix, insensitive)
}

fn contains_run(segments: &[String], needle: &[&str]) -> bool {
    let folded: Vec<String> = segments.iter().map(|segment| fold(segment)).collect();
    let want: Vec<String> = needle.iter().map(|part| fold(part)).collect();
    folded.windows(want.len()).any(|window| window == want.as_slice())
}

const POSIX_SYSTEM: &[&[&str]] = &[
    &["etc"],
    &["root"],
    &["var", "lib"],
    &["proc"],
    &["sys"],
    &["dev"],
    &["boot"],
    &["System"],
    &["private", "etc"],
    &["private", "var", "root"],
];

const CREDENTIAL_SEGMENTS: &[&str] = &[".ssh", ".gnupg", ".aws", ".kube", ".docker"];

const KEYRINGS: &[&[&str]] = &[
    &[".local", "share", "keyrings"],
    &[".local", "share", "kwalletd"],
    &[".gnome2", "keyrings"],
    &[".password-store"],
    &["Library", "Keychains"],
    &["Microsoft", "Credentials"],
    &["Microsoft", "Protect"],
    &["Microsoft", "Vault"],
    &["Microsoft", "Crypto"],
];

const BROWSER_PROFILES: &[&[&str]] = &[
    &["BraveSoftware"],
    &[".mozilla"],
    &[".config", "google-chrome"],
    &[".config", "google-chrome-beta"],
    &[".config", "google-chrome-unstable"],
    &[".config", "chromium"],
    &[".config", "microsoft-edge"],
    &[".config", "microsoft-edge-beta"],
    &[".config", "microsoft-edge-dev"],
    &[".config", "vivaldi"],
    &[".config", "vivaldi-snapshot"],
    &[".config", "opera"],
    &[".config", "opera-beta"],
    &["snap", "brave"],
    &["snap", "opera"],
    &[".var", "app", "com.brave.Browser"],
    &[".var", "app", "com.vivaldi.Vivaldi"],
    &[".var", "app", "com.opera.Opera"],
    &["snap", "chromium"],
    &["snap", "firefox"],
    &[".var", "app", "org.mozilla.firefox"],
    &[".var", "app", "org.chromium.Chromium"],
    &[".var", "app", "com.google.Chrome"],
    &[".var", "app", "com.microsoft.Edge"],
    &["Library", "Application Support", "Google", "Chrome"],
    &["Library", "Application Support", "Chromium"],
    &["Library", "Application Support", "Microsoft Edge"],
    &["Library", "Application Support", "Firefox"],
    &["Library", "Application Support", "Vivaldi"],
    &["Library", "Application Support", "com.operasoftware.Opera"],
    &["Library", "Safari"],
    &["Library", "Containers", "com.apple.Safari"],
    &["Library", "Cookies"],
    &["Google", "Chrome", "User Data"],
    &["Chromium", "User Data"],
    &["Microsoft", "Edge", "User Data"],
    &["Mozilla", "Firefox"],
    &["Vivaldi", "User Data"],
    &["Opera Software"],
];

/// The single-segment runs and multi-segment runs a device looks for INSIDE a location (credentials, keyrings,
/// browser profiles), for `crate::worker::tree_inputs`.
#[must_use]
pub fn held_runs() -> Vec<Vec<&'static str>> {
    CREDENTIAL_SEGMENTS
        .iter()
        .map(|segment| vec![*segment])
        .chain(KEYRINGS.iter().map(|run| run.to_vec()))
        .chain(BROWSER_PROFILES.iter().map(|run| run.to_vec()))
        .collect()
}

/// Why `path` may not be a local-input source on a device of `platform` (whose own data folders are
/// `own_data_dirs`), or `None` when it may. The caller still checks every joined input location and the real path.
#[must_use]
pub fn input_source_refusal(
    path: &str,
    platform: InputSourcePlatform,
    own_data_dirs: &[String],
) -> Option<InputSourceRefusal> {
    let parsed = match parse(path, platform) {
        Parse::Malformed => return Some(InputSourceRefusal::Malformed),
        Parse::NotAbsolute => return Some(InputSourceRefusal::NotAbsolute),
        Parse::Ok(parsed) => parsed,
    };
    let segments = &parsed.segments;
    let insensitive = platform != InputSourcePlatform::Linux;
    let root_bytes = parsed.root.as_bytes();
    let drive = root_bytes.len() == 2 && root_bytes[0].is_ascii_lowercase() && root_bytes[1] == b':';
    if segments.is_empty() && (parsed.root.is_empty() || drive) {
        return Some(InputSourceRefusal::Root);
    }
    if platform == InputSourcePlatform::Windows {
        let top = fold(segments.first().map_or("", String::as_str));
        if drive && (top == "windows" || top.starts_with("program files")) {
            return Some(InputSourceRefusal::System);
        }
    } else if POSIX_SYSTEM
        .iter()
        .any(|prefix| starts_with(segments, prefix, insensitive))
    {
        return Some(InputSourceRefusal::System);
    }
    if segments
        .iter()
        .any(|segment| CREDENTIAL_SEGMENTS.contains(&fold(segment).as_str()))
    {
        return Some(InputSourceRefusal::Credentials);
    }
    if KEYRINGS.iter().any(|run| contains_run(segments, run)) {
        return Some(InputSourceRefusal::Keyring);
    }
    if BROWSER_PROFILES.iter().any(|run| contains_run(segments, run)) {
        return Some(InputSourceRefusal::BrowserProfile);
    }
    for own in own_data_dirs {
        let Parse::Ok(dir) = parse(own, platform) else {
            continue;
        };
        if dir.root == parsed.root && starts_with_owned(segments, &dir.segments, insensitive) {
            return Some(InputSourceRefusal::WorkerData);
        }
    }
    None
}

fn strictly_above(segments: &[String], of: &[String], insensitive: bool) -> bool {
    segments.len() < of.len() && starts_with_owned(of, segments, insensitive)
}

fn strictly_above_fixed(segments: &[String], of: &[&str], insensitive: bool) -> bool {
    let of: Vec<String> = of.iter().map(|part| (*part).to_owned()).collect();
    strictly_above(segments, &of, insensitive)
}

/// Whether the last segments of `segments` are the first (not all) of `run`: the folder holds that run (folded).
fn holds_run(segments: &[String], run: &[&str]) -> bool {
    let folded: Vec<String> = segments.iter().map(|segment| fold(segment)).collect();
    (1..run.len()).any(|take| {
        take <= folded.len()
            && folded[folded.len() - take..]
                .iter()
                .zip(run)
                .all(|(own, want)| *own == fold(want))
    })
}

/// Why a LOCATION may not be linked (or copied) into a tree whole, or `None` (review F1): the folder for one declared
/// input (`paths`) and every `<root>/<declared input>`. Everything [`input_source_refusal`] refuses, plus a folder
/// that HOLDS a refused one: an ancestor of a system folder (`/var`; a drive's `\ProgramData`), a home or the folder
/// of homes (`/home/<x>`, `/Users/<x>`, `\Users\<x>`), a folder whose last segments begin a keyring or browser run
/// (`~/.config`, `~/Library`, `AppData\Roaming\Microsoft`), an ancestor of one of the worker's own data folders.
/// The mirror of `inputLocationRefusal`; the shared table's `locationCases` run on both sides.
#[must_use]
pub fn input_location_refusal(
    path: &str,
    platform: InputSourcePlatform,
    own_data_dirs: &[String],
) -> Option<InputSourceRefusal> {
    if let Some(refusal) = input_source_refusal(path, platform, own_data_dirs) {
        return Some(refusal);
    }
    let Parse::Ok(parsed) = parse(path, platform) else {
        return Some(InputSourceRefusal::Malformed);
    };
    let segments = &parsed.segments;
    let insensitive = platform != InputSourcePlatform::Linux;
    let top = fold(segments.first().map_or("", String::as_str));
    if platform == InputSourcePlatform::Windows {
        let root_bytes = parsed.root.as_bytes();
        let drive = root_bytes.len() == 2 && root_bytes[0].is_ascii_lowercase() && root_bytes[1] == b':';
        if drive {
            if segments.len() == 1 && top == "programdata" {
                return Some(InputSourceRefusal::System);
            }
            if segments.len() <= 2 && (top == "users" || top == "documents and settings") {
                return Some(InputSourceRefusal::Credentials);
            }
        }
    } else {
        if POSIX_SYSTEM
            .iter()
            .any(|prefix| strictly_above_fixed(segments, prefix, insensitive))
        {
            return Some(InputSourceRefusal::System);
        }
        let first = segments.first().map_or("", String::as_str);
        let homes = if insensitive {
            top == "users" || top == "home"
        } else {
            first == "home" || first == "Users"
        };
        if homes && segments.len() <= 2 {
            return Some(InputSourceRefusal::Credentials);
        }
    }
    if KEYRINGS.iter().any(|run| holds_run(segments, run)) {
        return Some(InputSourceRefusal::Keyring);
    }
    if BROWSER_PROFILES.iter().any(|run| holds_run(segments, run)) {
        return Some(InputSourceRefusal::BrowserProfile);
    }
    for own in own_data_dirs {
        let Parse::Ok(dir) = parse(own, platform) else {
            continue;
        };
        if dir.root == parsed.root && strictly_above(segments, &dir.segments, insensitive) {
            return Some(InputSourceRefusal::WorkerData);
        }
    }
    None
}

/// Whether `path` is refused as a local-input source.
#[must_use]
pub fn is_forbidden_input_source(path: &str, platform: InputSourcePlatform, own_data_dirs: &[String]) -> bool {
    input_source_refusal(path, platform, own_data_dirs).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    /// The shared table (the TypeScript test runs the same file).
    const TABLE: &str = include_str!("../../../packages/tool-host/src/protocol/input-sources.cases.json");

    #[test]
    fn the_shared_table_holds_rule_for_rule() {
        let table: Value = serde_json::from_str(TABLE).unwrap();
        let dirs = |platform: &str| -> Vec<String> {
            table["ownDataDirs"][platform]
                .as_array()
                .unwrap()
                .iter()
                .map(|dir| dir.as_str().unwrap().to_owned())
                .collect()
        };
        let cases = table["cases"].as_array().unwrap();
        assert!(cases.len() > 100);
        let mut failures = Vec::new();
        for case in cases {
            let name = case["platform"].as_str().unwrap();
            let platform = InputSourcePlatform::parse(name).unwrap();
            let path = case["path"].as_str().unwrap();
            let expect = case["expect"].as_str();
            let got = input_source_refusal(path, platform, &dirs(name)).map(InputSourceRefusal::as_str);
            if got != expect {
                failures.push(format!("{name} {path:?}: expected {expect:?}, got {got:?}"));
            }
            assert_eq!(is_forbidden_input_source(path, platform, &dirs(name)), expect.is_some());
        }
        assert!(failures.is_empty(), "{failures:#?}");
    }

    #[test]
    fn the_shared_location_table_holds_rule_for_rule() {
        let table: Value = serde_json::from_str(TABLE).unwrap();
        let cases = table["locationCases"].as_array().unwrap();
        assert!(cases.len() > 20);
        let mut failures = Vec::new();
        for case in cases {
            let name = case["platform"].as_str().unwrap();
            let platform = InputSourcePlatform::parse(name).unwrap();
            let dirs: Vec<String> = table["ownDataDirs"][name]
                .as_array()
                .unwrap()
                .iter()
                .map(|dir| dir.as_str().unwrap().to_owned())
                .collect();
            let path = case["path"].as_str().unwrap();
            let expect = case["expect"].as_str();
            let got = input_location_refusal(path, platform, &dirs).map(InputSourceRefusal::as_str);
            if got != expect {
                failures.push(format!("{name} {path:?}: expected {expect:?}, got {got:?}"));
            }
        }
        assert!(failures.is_empty(), "{failures:#?}");
    }

    #[test]
    fn an_over_long_path_is_malformed_and_unknown_data_folders_are_not_applied() {
        let long = format!("/srv/{}", "a".repeat(INPUT_SOURCE_MAX_CHARS));
        assert_eq!(
            input_source_refusal(&long, InputSourcePlatform::Linux, &[]),
            Some(InputSourceRefusal::Malformed)
        );
        assert_eq!(
            input_source_refusal("/opt/autohub/data/code-worker", InputSourcePlatform::Linux, &[]),
            None
        );
    }
}
