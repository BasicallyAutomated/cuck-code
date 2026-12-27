//! Translating between the protocol's shapes (root-relative paths, 1-based positions) and LSP's (file URIs, 0-based
//! positions, numeric kinds and severities): the Rust mirror of `packages/tool-host/src/lsp/convert.ts`.

use std::fmt::Write as _;

use serde_json::{Map, Value, json};

/// Hard caps, the same as the TypeScript host's `LSP_LIMITS`.
pub const MAX_LOCATIONS: usize = 500;
pub const MAX_SYMBOLS: usize = 2_000;
pub const MAX_DIAGNOSTICS_PER_FILE: usize = 200;
pub const MAX_DIAGNOSTIC_PATHS: usize = 50;
pub const MAX_HOVER_CHARS: usize = 8_000;
pub const DEFAULT_WAIT_MS: u64 = 5_000;
pub const MAX_WAIT_MS: i64 = 60_000;
pub const MAX_POSITION: i64 = 10_000_000;

/// Forward slashes, no trailing slash, a Windows drive letter lower-cased.
#[must_use]
pub fn slash_path(absolute: &str) -> String {
    let mut out = absolute.replace('\\', "/");
    let bytes = out.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        out.replace_range(0..1, &drive.to_string());
    }
    while out.len() > 1 && out.ends_with('/') {
        out.pop();
    }
    out
}

fn encode_segment(segment: &str) -> String {
    let mut out = String::new();
    for byte in segment.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

/// `/a/b c.ts` → `file:///a/b%20c.ts`; `C:\x\y.ts` → `file:///c%3A/x/y.ts` (like `encodeURIComponent` per segment).
#[must_use]
pub fn file_uri(absolute: &str) -> String {
    let path = slash_path(absolute);
    let trimmed = path.strip_prefix('/').unwrap_or(&path);
    let segments: Vec<String> = trimmed.split('/').map(encode_segment).collect();
    format!("file:///{}", segments.join("/"))
}

fn decode_percent(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = text.get(index + 1..index + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The absolute forward-slash path a `file:` URI names; `None` for another scheme, a host or a malformed one.
#[must_use]
pub fn uri_path(uri: &str) -> Option<String> {
    let rest = uri.strip_prefix("file://")?;
    if !rest.starts_with('/') {
        return None;
    }
    let mut decoded = decode_percent(rest)?;
    let bytes = decoded.as_bytes();
    if bytes.len() >= 3 && bytes[0] == b'/' && bytes[2] == b':' && bytes[1].is_ascii_alphabetic() {
        decoded.remove(0);
    }
    Some(slash_path(&decoded))
}

/// Which roots a URI may lie under, and whether case is folded (Windows).
#[derive(Clone, Debug)]
pub struct RootSpec {
    pub roots: Vec<String>,
    pub case_insensitive: bool,
}

/// The root-relative path of a `file:` URI; `None` when it lies outside every root.
#[must_use]
pub fn relative_of(uri: &str, spec: &RootSpec) -> Option<String> {
    let absolute = uri_path(uri)?;
    let fold = |text: &str| {
        if spec.case_insensitive {
            text.to_lowercase()
        } else {
            text.to_owned()
        }
    };
    for root_text in &spec.roots {
        let root = slash_path(root_text);
        if fold(&absolute) == fold(&root) {
            return Some(".".to_owned());
        }
        let prefix = format!("{root}/");
        if !fold(&absolute).starts_with(&fold(&prefix)) {
            continue;
        }
        let rel = &absolute[prefix.len()..];
        if rel.is_empty()
            || rel
                .split('/')
                .any(|part| part.is_empty() || part == "." || part == "..")
        {
            return None;
        }
        return Some(rel.to_owned());
    }
    None
}

fn int(value: Option<&Value>) -> i64 {
    value.and_then(Value::as_i64).unwrap_or(0).max(0)
}

/// LSP's 0-based range → the protocol's 1-based one.
#[must_use]
pub fn range_of(value: Option<&Value>) -> Option<Value> {
    let range = value?.as_object()?;
    let start = range.get("start")?.as_object()?;
    let end = range.get("end")?.as_object()?;
    Some(json!({
        "start": { "line": int(start.get("line")) + 1, "column": int(start.get("character")) + 1 },
        "end": { "line": int(end.get("line")) + 1, "column": int(end.get("character")) + 1 },
    }))
}

/// The protocol's 1-based position → LSP's.
#[must_use]
pub fn lsp_position(line: i64, column: i64) -> Value {
    json!({ "line": line - 1, "character": column - 1 })
}

/// Locations from a definition or references answer (`Location`, `Location[]`, `LocationLink[]`), inside the root
/// only: `(locations, outsideRoot, truncated)`.
#[must_use]
pub fn locations_of(value: &Value, spec: &RootSpec, limit: usize) -> (Vec<Value>, usize, bool) {
    let items: Vec<&Value> = match value {
        Value::Null => Vec::new(),
        Value::Array(items) => items.iter().collect(),
        other => vec![other],
    };
    let mut locations = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut outside = 0;
    let mut truncated = false;
    for item in items {
        let Some(object) = item.as_object() else { continue };
        let uri = object
            .get("targetUri")
            .or_else(|| object.get("uri"))
            .and_then(Value::as_str);
        let range = range_of(
            object
                .get("targetSelectionRange")
                .or_else(|| object.get("targetRange"))
                .or_else(|| object.get("range")),
        );
        let (Some(uri), Some(range)) = (uri, range) else {
            continue;
        };
        let Some(path) = relative_of(uri, spec) else {
            outside += 1;
            continue;
        };
        let key = format!("{path}:{}:{}", range["start"]["line"], range["start"]["column"]);
        if !seen.insert(key) {
            continue;
        }
        if locations.len() >= limit {
            truncated = true;
            continue;
        }
        locations.push(json!({ "path": path, "range": range }));
    }
    (locations, outside, truncated)
}

const SYMBOL_KINDS: [&str; 26] = [
    "file",
    "module",
    "namespace",
    "package",
    "class",
    "method",
    "property",
    "field",
    "constructor",
    "enum",
    "interface",
    "function",
    "variable",
    "constant",
    "string",
    "number",
    "boolean",
    "array",
    "object",
    "key",
    "null",
    "enumMember",
    "struct",
    "event",
    "operator",
    "typeParameter",
];

fn symbol_kind(value: Option<&Value>) -> &'static str {
    value
        .and_then(Value::as_u64)
        .and_then(|kind| usize::try_from(kind).ok())
        .and_then(|kind| kind.checked_sub(1))
        .and_then(|index| SYMBOL_KINDS.get(index))
        .copied()
        .unwrap_or("unknown")
}

fn non_empty(value: Option<&Value>) -> Value {
    match value.and_then(Value::as_str) {
        Some(text) if !text.is_empty() => Value::String(text.to_owned()),
        _ => Value::Null,
    }
}

fn visit_symbols(items: &[Value], container: &Value, depth: u64, out: &mut Vec<Value>, truncated: &mut bool) {
    for item in items {
        let Some(object) = item.as_object() else { continue };
        let Some(name) = object.get("name").and_then(Value::as_str) else {
            continue;
        };
        let range = range_of(
            object
                .get("range")
                .or_else(|| object.get("location").and_then(|location| location.get("range"))),
        );
        let Some(range) = range else { continue };
        if out.len() >= MAX_SYMBOLS {
            *truncated = true;
            return;
        }
        let own = match object.get("containerName").and_then(Value::as_str) {
            Some(text) => non_empty(Some(&Value::String(text.to_owned()))),
            None => container.clone(),
        };
        out.push(json!({
            "name": name,
            "kind": symbol_kind(object.get("kind")),
            "detail": non_empty(object.get("detail")),
            "selection": range_of(object.get("selectionRange")).unwrap_or_else(|| range.clone()),
            "range": range,
            "container": own,
            "depth": depth,
        }));
        if let Some(Value::Array(children)) = object.get("children") {
            visit_symbols(children, &Value::String(name.to_owned()), depth + 1, out, truncated);
        }
    }
}

/// `DocumentSymbol[]` or `SymbolInformation[]` → depth-first symbols and whether they were cut.
#[must_use]
pub fn symbols_of(value: &Value) -> (Vec<Value>, bool) {
    let mut out = Vec::new();
    let mut truncated = false;
    if let Value::Array(items) = value {
        visit_symbols(items, &Value::Null, 0, &mut out, &mut truncated);
    }
    (out, truncated)
}

/// One `publishDiagnostics` entry.
#[must_use]
pub fn diagnostic_of(value: &Value) -> Option<Value> {
    let object = value.as_object()?;
    let range = range_of(object.get("range"))?;
    let message = object.get("message")?.as_str()?;
    let severity = match object.get("severity").and_then(Value::as_u64) {
        Some(2) => "warning",
        Some(3) => "information",
        Some(4) => "hint",
        _ => "error",
    };
    let code = match object.get("code") {
        Some(Value::String(text)) => Value::String(text.clone()),
        Some(Value::Number(number)) => Value::String(number.to_string()),
        _ => Value::Null,
    };
    let source = object
        .get("source")
        .and_then(Value::as_str)
        .map_or(Value::Null, |text| Value::String(text.to_owned()));
    Some(json!({
        "range": range,
        "severity": severity,
        "message": message.chars().take(2_000).collect::<String>(),
        "source": source,
        "code": code,
    }))
}

fn flatten(item: &Value) -> String {
    match item {
        Value::String(text) => text.clone(),
        Value::Array(items) => items
            .iter()
            .map(flatten)
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n"),
        Value::Object(object) => {
            let Some(text) = object.get("value").and_then(Value::as_str) else {
                return String::new();
            };
            match object.get("language").and_then(Value::as_str) {
                Some(language) => format!("```{language}\n{text}\n```"),
                None => text.to_owned(),
            }
        }
        _ => String::new(),
    }
}

/// A hover's `contents` as one text (`None` when empty), cut at `MAX_HOVER_CHARS` UTF-16 units.
#[must_use]
pub fn hover_text(value: &Value) -> Option<String> {
    let contents = value
        .as_object()
        .and_then(|object: &Map<String, Value>| object.get("contents"))?;
    let text = flatten(contents);
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    Some(crate::text::utf16_prefix(text, MAX_HOVER_CHARS).to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uris_round_trip_like_the_typescript_reference() {
        assert_eq!(file_uri("/a/b c.ts"), "file:///a/b%20c.ts");
        assert_eq!(file_uri("C:\\x\\y.ts"), "file:///c%3A/x/y.ts");
        assert_eq!(uri_path("file:///c%3A/x/y.ts").as_deref(), Some("c:/x/y.ts"));
        assert_eq!(uri_path("file:///a/b%20c.ts").as_deref(), Some("/a/b c.ts"));
        assert_eq!(uri_path("http://x/a"), None);
        assert_eq!(uri_path("file://server/share/a"), None);
    }

    #[test]
    fn a_location_outside_the_root_is_never_relative() {
        let spec = RootSpec {
            roots: vec!["/p/project".to_owned()],
            case_insensitive: false,
        };
        assert_eq!(
            relative_of("file:///p/project/src/a.ts", &spec).as_deref(),
            Some("src/a.ts")
        );
        assert_eq!(relative_of("file:///p/project-other/a.ts", &spec), None);
        assert_eq!(relative_of("file:///p/project/../x.ts", &spec), None);
        assert_eq!(relative_of("file:///p/outside/a.ts", &spec), None);
    }

    #[test]
    fn positions_are_one_based_in_and_out() {
        let range = range_of(Some(
            &json!({ "start": { "line": 0, "character": 16 }, "end": { "line": 0, "character": 19 } }),
        ));
        assert_eq!(
            range,
            Some(json!({ "start": { "line": 1, "column": 17 }, "end": { "line": 1, "column": 20 } }))
        );
        assert_eq!(lsp_position(7, 30), json!({ "line": 6, "character": 29 }));
    }
}
