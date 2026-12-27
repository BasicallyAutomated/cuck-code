//! Structured test results (`packages/tool-host/src/reports` and `lib/xml.ts`): `JUnit` XML (the format most
//! runners can write) and TAP 13/14 (node's `--test-reporter=tap`, tap, tape), into the protocol's suites and cases.

use std::collections::BTreeMap;
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TestLocation {
    pub path: String,
    pub line: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TestFailure {
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<TestLocation>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCase {
    pub name: String,
    pub full_name: String,
    pub status: &'static str,
    pub duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure: Option<TestFailure>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TestSuite {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    pub cases: Vec<TestCase>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestSummary {
    pub total: usize,
    pub passed: usize,
    pub failed: usize,
    pub skipped: usize,
    pub duration_ms: u64,
}

/// A path a runner printed → root-relative, or None when outside.
pub type Relativize<'a> = &'a dyn Fn(&str) -> Option<String>;

fn cap_text(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_owned();
    }
    let mut out: String = text.chars().take(max - 1).collect();
    out.push('…');
    out
}

static LOCATION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?:file://)?((?:[A-Za-z]:)?[^\s():'"]+\.[A-Za-z0-9]+):(\d+)(?::(\d+))?"#).expect("location")
});

/// The first `path:line[:column]` in a stack or message that is inside the project.
fn location_in(text: &str, relativize: Relativize<'_>) -> Option<TestLocation> {
    for found in LOCATION.captures_iter(text) {
        let raw = &found[1];
        if raw.contains("node_modules") || raw.starts_with("node:") {
            continue;
        }
        let Some(path) = relativize(raw) else { continue };
        return Some(TestLocation {
            path,
            line: found[2].parse().unwrap_or(0),
            column: found.get(3).and_then(|column| column.as_str().parse().ok()),
        });
    }
    None
}

#[must_use]
pub fn summarize(suites: &[TestSuite], duration_ms: u64) -> TestSummary {
    let cases = suites.iter().flat_map(|suite| &suite.cases);
    let mut summary = TestSummary {
        total: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        duration_ms,
    };
    for case in cases {
        summary.total += 1;
        match case.status {
            "passed" => summary.passed += 1,
            "failed" => summary.failed += 1,
            "skipped" | "todo" => summary.skipped += 1,
            _ => {}
        }
    }
    summary
}

// ── XML ─────────────────────────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Default)]
struct XmlElement {
    name: String,
    attributes: BTreeMap<String, String>,
    children: Vec<XmlElement>,
    text: String,
}

static ENTITY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"&(#x[0-9a-fA-F]+|#\d+|[a-z]+);").expect("entity"));
static ATTRIBUTE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')"#).expect("attribute"));

fn decode_entities(text: &str) -> String {
    ENTITY
        .replace_all(text, |found: &regex::Captures<'_>| {
            let reference = &found[1];
            let char = if let Some(hex) = reference.strip_prefix("#x") {
                u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
            } else if let Some(decimal) = reference.strip_prefix('#') {
                decimal.parse::<u32>().ok().and_then(char::from_u32)
            } else {
                match reference {
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "amp" => Some('&'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    _ => None,
                }
            };
            char.map_or_else(|| found[0].to_owned(), |char| char.to_string())
        })
        .into_owned()
}

/// A minimal, non-validating XML reader (no DTDs: a document with one is refused, so nothing expands).
fn parse_xml(source: &str) -> Option<XmlElement> {
    if source.to_ascii_lowercase().contains("<!doctype") {
        return None;
    }
    let mut stack: Vec<XmlElement> = Vec::new();
    let mut root: Option<XmlElement> = None;
    let mut i = 0;
    let finish = |node: XmlElement, stack: &mut Vec<XmlElement>, root: &mut Option<XmlElement>| {
        if let Some(parent) = stack.last_mut() {
            parent.children.push(node);
        } else if root.is_none() {
            *root = Some(node);
        }
    };
    while i < source.len() {
        let open = source[i..].find('<').map(|offset| offset + i);
        let text = &source[i..open.unwrap_or(source.len())];
        if let Some(current) = stack.last_mut()
            && !text.is_empty()
        {
            current.text.push_str(&decode_entities(text));
        }
        let Some(open) = open else { break };
        let rest = &source[open..];
        if rest.starts_with("<!--") {
            i = open + 4 + source[open + 4..].find("-->")? + 3;
        } else if rest.starts_with("<![CDATA[") {
            let end = open + 9 + source[open + 9..].find("]]>")?;
            if let Some(current) = stack.last_mut() {
                current.text.push_str(&source[open + 9..end]);
            }
            i = end + 3;
        } else if rest.starts_with("<?") {
            i = open + 2 + source[open + 2..].find("?>")? + 2;
        } else if rest.starts_with("</") {
            let end = open + source[open..].find('>')?;
            let name = source[open + 2..end].trim();
            let node = stack.pop()?;
            if node.name != name {
                return None;
            }
            finish(node, &mut stack, &mut root);
            i = end + 1;
        } else {
            let end = open + source[open..].find('>')?;
            let mut body = &source[open + 1..end];
            let self_closing = body.ends_with('/');
            if self_closing {
                body = &body[..body.len() - 1];
            }
            let name_end = body
                .find(|char: char| char.is_whitespace() || char == '/' || char == '>')
                .unwrap_or(body.len());
            let name = &body[..name_end];
            if name.is_empty() {
                return None;
            }
            let mut attributes = BTreeMap::new();
            for found in ATTRIBUTE.captures_iter(&body[name_end..]) {
                let value = found.get(3).or_else(|| found.get(4)).map_or("", |value| value.as_str());
                attributes.insert(found[1].to_owned(), decode_entities(value));
            }
            let node = XmlElement {
                name: name.to_owned(),
                attributes,
                children: Vec::new(),
                text: String::new(),
            };
            if self_closing {
                finish(node, &mut stack, &mut root);
            } else {
                stack.push(node);
            }
            i = end + 1;
        }
    }
    if stack.is_empty() { root } else { None }
}

fn descendants<'a>(element: &'a XmlElement, name: &str, out: &mut Vec<&'a XmlElement>) {
    for child in &element.children {
        if child.name == name {
            out.push(child);
        }
        descendants(child, name, out);
    }
}

fn seconds(value: Option<&String>) -> u64 {
    value
        .and_then(|text| text.parse::<f64>().ok())
        .filter(|number| number.is_finite() && *number > 0.0)
        .map_or(0, |number| (number * 1000.0).round() as u64)
}

fn junit_failure(testcase: &XmlElement, relativize: Relativize<'_>) -> Option<TestFailure> {
    let node = testcase
        .children
        .iter()
        .find(|child| child.name == "failure" || child.name == "error")?;
    let stack = node.text.trim().to_owned();
    let message = node
        .attributes
        .get("message")
        .cloned()
        .unwrap_or_else(|| stack.split('\n').next().unwrap_or("").to_owned())
        .trim()
        .to_owned();
    let message = if message.is_empty() { node.name.clone() } else { message };
    let line = testcase
        .attributes
        .get("line")
        .and_then(|line| line.parse::<u64>().ok())
        .filter(|line| *line > 0);
    let location = match (testcase.attributes.get("file"), line) {
        (Some(file), Some(line)) => Some(TestLocation {
            path: relativize(file).unwrap_or_else(|| file.clone()),
            line,
            column: None,
        }),
        _ => location_in(&stack, relativize),
    };
    Some(TestFailure {
        message: cap_text(&message, 1_000),
        stack: (!stack.is_empty()).then(|| cap_text(&stack, 4_096)),
        expected: None,
        actual: None,
        location,
    })
}

static CASE_SPLIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+[>›]\s+").expect("case split"));

/// `JUnit` XML → test suites; None when it is not XML this reader understands.
#[must_use]
pub fn parse_junit(xml: &str, relativize: Relativize<'_>) -> Option<Vec<TestSuite>> {
    let root = parse_xml(xml)?;
    let mut suites: Vec<&XmlElement> = Vec::new();
    if root.name == "testsuite" {
        suites.push(&root);
    } else {
        descendants(&root, "testsuite", &mut suites);
    }
    Some(
        suites
            .into_iter()
            .map(|suite| {
                let file = suite.attributes.get("file");
                let cases = suite
                    .children
                    .iter()
                    .filter(|child| child.name == "testcase")
                    .map(|testcase| {
                        let name = testcase.attributes.get("name").cloned().unwrap_or_default();
                        let class_name = testcase.attributes.get("classname");
                        let failure = junit_failure(testcase, relativize);
                        let skipped = testcase.children.iter().any(|child| child.name == "skipped");
                        let case_file = testcase.attributes.get("file").or(file);
                        let parts: Vec<&str> = CASE_SPLIT.split(&name).collect();
                        let file = case_file
                            .or(class_name)
                            .map(|path| relativize(path).unwrap_or_else(|| path.clone()));
                        TestCase {
                            name: parts.last().map_or_else(|| name.clone(), |last| (*last).to_owned()),
                            full_name: parts.join(" › "),
                            status: if failure.is_some() {
                                "failed"
                            } else if skipped {
                                "skipped"
                            } else {
                                "passed"
                            },
                            duration_ms: seconds(testcase.attributes.get("time")),
                            file,
                            failure,
                        }
                    })
                    .collect::<Vec<_>>();
                TestSuite {
                    name: suite.attributes.get("name").cloned().unwrap_or_default(),
                    file: file.map(|path| relativize(path).unwrap_or_else(|| path.clone())),
                    cases,
                }
            })
            .filter(|suite| !suite.cases.is_empty())
            .collect(),
    )
}

// ── TAP ─────────────────────────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct Point {
    indent: usize,
    ok: bool,
    name: String,
    directive: Option<&'static str>,
    yaml: BTreeMap<String, String>,
}

static POINT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(\s*)(not ok|ok)\b\s*(\d+)?\s*(?:-\s*)?(.*?)\s*(?:#\s*(SKIP|TODO)\b.*)?$").expect("tap point")
});
static YAML_KEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(\s*)([A-Za-z_][\w-]*):\s*(.*)$").expect("yaml key"));
static BLOCK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[|>][-+]?$").expect("yaml block"));

fn leading_spaces(line: &str) -> Option<usize> {
    line.find(|char: char| !char.is_whitespace())
}

/// The flat `key: value` pairs of a YAML diagnostics block (nested maps flattened as `a.b`; `|` blocks kept).
fn parse_yaml(lines: &[&str]) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut prefixes: Vec<(usize, String)> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let Some(found) = YAML_KEY.captures(line) else {
            i += 1;
            continue;
        };
        let indent = found[1].len();
        while prefixes.last().is_some_and(|(at, _)| *at >= indent) {
            prefixes.pop();
        }
        let mut key_parts: Vec<String> = prefixes.iter().map(|(_, key)| key.clone()).collect();
        key_parts.push(found[2].to_owned());
        let key = key_parts.join(".");
        let mut value = found[3].to_owned();
        if value.is_empty() {
            prefixes.push((indent, found[2].to_owned()));
            i += 1;
            continue;
        }
        if BLOCK.is_match(&value) {
            let mut block: Vec<&str> = Vec::new();
            while i + 1 < lines.len() {
                let next = lines[i + 1];
                let continues = next.trim().is_empty()
                    || (next.starts_with(char::is_whitespace) && leading_spaces(next).is_some_and(|at| at > indent));
                if !continues {
                    break;
                }
                i += 1;
                block.push(next);
            }
            let strip = block
                .iter()
                .filter(|line| !line.trim().is_empty())
                .filter_map(|line| leading_spaces(line))
                .min()
                .unwrap_or(0);
            block
                .iter()
                .map(|line| line.get(strip..).unwrap_or(""))
                .collect::<Vec<_>>()
                .join("\n")
                .trim_end()
                .clone_into(&mut value);
        } else if value.len() >= 2 && value.starts_with('\'') && value.ends_with('\'') {
            value = value[1..value.len() - 1].replace("''", "'");
        } else if value.len() >= 2 && value.starts_with('"') && value.ends_with('"') {
            value = value[1..value.len() - 1].replace("\\n", "\n").replace("\\\"", "\"");
        }
        out.insert(key, value);
        i += 1;
    }
    out
}

fn read_points(output: &str) -> Vec<Point> {
    let normalized = output.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut points = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let Some(found) = POINT.captures(lines[i]) else {
            i += 1;
            continue;
        };
        let indent = found[1].len();
        let mut yaml = BTreeMap::new();
        if lines.get(i + 1).is_some_and(|next| next.trim() == "---") {
            let mut block = Vec::new();
            let mut j = i + 2;
            while j < lines.len() && lines[j].trim() != "..." {
                block.push(lines[j]);
                j += 1;
            }
            yaml = parse_yaml(&block);
            i = j;
        }
        let directive = found.get(5).map(|directive| directive.as_str().to_lowercase());
        points.push(Point {
            indent,
            ok: found[2].eq_ignore_ascii_case("ok"),
            name: found.get(4).map_or("", |name| name.as_str()).trim().to_owned(),
            directive: match directive.as_deref() {
                Some("skip") => Some("skip"),
                Some("todo") => Some("todo"),
                _ => None,
            },
            yaml,
        });
        i += 1;
    }
    points
}

fn tap_failure(point: &Point, relativize: Relativize<'_>) -> TestFailure {
    let yaml = &point.yaml;
    let message = yaml
        .get("error")
        .or_else(|| yaml.get("message"))
        .or_else(|| yaml.get("failureType"))
        .map_or("failed", String::as_str);
    let place = yaml
        .get("location")
        .or_else(|| yaml.get("at"))
        .or_else(|| yaml.get("at.file"));
    let stack = yaml.get("stack");
    let location = place
        .and_then(|place| location_in(place, relativize))
        .or_else(|| stack.and_then(|stack| location_in(stack, relativize)));
    TestFailure {
        message: cap_text(message.split('\n').next().unwrap_or(message), 1_000),
        stack: stack.map(|stack| cap_text(stack, 4_096)),
        expected: yaml.get("expected").map(|text| cap_text(text, 1_000)),
        actual: yaml.get("actual").map(|text| cap_text(text, 1_000)),
        location,
    }
}

struct Node {
    point: Point,
    children: Vec<Node>,
}

fn visit(
    node: &Node,
    path: &[String],
    suite: &str,
    suites: &mut Vec<(String, Vec<TestCase>)>,
    relativize: Relativize<'_>,
) {
    let mut names = path.to_vec();
    names.push(node.point.name.clone());
    if !node.children.is_empty() || node.point.yaml.get("type").is_some_and(|kind| kind == "suite") {
        for child in &node.children {
            visit(child, &names, suite, suites, relativize);
        }
        return;
    }
    let duration = node
        .point
        .yaml
        .get("duration_ms")
        .and_then(|text| text.parse::<f64>().ok())
        .filter(|number| number.is_finite());
    let status = match node.point.directive {
        Some("skip") => "skipped",
        Some("todo") => "todo",
        _ if node.point.ok => "passed",
        _ => "failed",
    };
    let case = TestCase {
        name: node.point.name.clone(),
        full_name: names.join(" › "),
        status,
        duration_ms: duration.map_or(0, |number| number.round().max(0.0) as u64),
        file: None,
        failure: (status == "failed").then(|| tap_failure(&node.point, relativize)),
    };
    match suites.iter_mut().find(|(name, _)| name == suite) {
        Some((_, cases)) => cases.push(case),
        None => suites.push((suite.to_owned(), vec![case])),
    }
}

/// TAP → test suites; None when the output has no test points (not TAP).
#[must_use]
pub fn parse_tap(output: &str, relativize: Relativize<'_>) -> Option<Vec<TestSuite>> {
    let points = read_points(output);
    if points.is_empty() {
        return None;
    }
    // A point closes the deeper points before it: they are its children.
    let mut pending: Vec<Node> = Vec::new();
    for point in points {
        let mut children = Vec::new();
        while pending.last().is_some_and(|node| node.point.indent > point.indent) {
            if let Some(child) = pending.pop() {
                children.insert(0, child);
            }
        }
        pending.push(Node { point, children });
    }
    let mut suites: Vec<(String, Vec<TestCase>)> = Vec::new();
    for node in &pending {
        let suite = if node.children.is_empty() {
            String::new()
        } else {
            node.point.name.clone()
        };
        visit(node, &[], &suite, &mut suites, relativize);
    }
    Some(
        suites
            .into_iter()
            .map(|(name, cases)| TestSuite {
                name,
                file: None,
                cases,
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[allow(clippy::unnecessary_wraps)] // a `Relativize`: inside the project (here: always)
    fn same(path: &str) -> Option<String> {
        Some(path.to_owned())
    }

    #[test]
    fn reads_node_tap_with_diagnostics() {
        let output = "TAP version 13\n# Subtest: adds\nnot ok 1 - adds\n  ---\n  duration_ms: 1.5\n  location: '/p/math.test.mjs:4:1'\n  failureType: 'testCodeFailure'\n  error: |-\n    Expected values to be strictly equal:\n    \n    -1 !== 5\n  expected: 5\n  actual: -1\n  ...\nok 2 - multiplies\n  ---\n  duration_ms: 0.2\n  ...\n1..2\n";
        let relativize = |path: &str| path.strip_prefix("/p/").map(str::to_owned);
        let suites = parse_tap(output, &relativize).unwrap();
        let cases: Vec<&TestCase> = suites.iter().flat_map(|suite| &suite.cases).collect();
        assert_eq!(cases.len(), 2);
        assert_eq!(cases[0].status, "failed");
        let failure = cases[0].failure.as_ref().unwrap();
        assert_eq!(failure.message, "Expected values to be strictly equal:");
        assert_eq!(failure.location.as_ref().unwrap().path, "math.test.mjs");
        assert_eq!(failure.location.as_ref().unwrap().line, 4);
        assert_eq!(failure.expected.as_deref(), Some("5"));
        assert_eq!(cases[1].status, "passed");
        assert_eq!(parse_tap("no tests here", &same), None);
    }

    #[test]
    fn nests_subtests_into_suites() {
        let output = "    ok 1 - inner a\n    not ok 2 - inner b # TODO later\nok 1 - outer\nok 2 - lone # SKIP no\n";
        let suites = parse_tap(output, &same).unwrap();
        assert_eq!(suites[0].name, "outer");
        assert_eq!(suites[0].cases[0].full_name, "outer › inner a");
        assert_eq!(suites[0].cases[1].status, "todo");
        assert_eq!(suites[1].cases[0].status, "skipped");
    }

    #[test]
    fn reads_junit_and_refuses_doctypes() {
        let xml = r#"<?xml version="1.0"?><testsuites><testsuite name="math" file="src/math.test.ts"><testcase name="add &gt; adds" time="0.002"><failure message="expected -1 to be 5">at src/math.test.ts:6:5</failure></testcase><testcase name="skip"><skipped/></testcase></testsuite></testsuites>"#;
        let suites = parse_junit(xml, &same).unwrap();
        assert_eq!(suites[0].cases[0].full_name, "add › adds");
        assert_eq!(suites[0].cases[0].name, "adds");
        assert_eq!(suites[0].cases[0].duration_ms, 2);
        assert_eq!(
            suites[0].cases[0]
                .failure
                .as_ref()
                .unwrap()
                .location
                .as_ref()
                .unwrap()
                .line,
            6
        );
        assert_eq!(suites[0].cases[1].status, "skipped");
        assert!(parse_junit("<!DOCTYPE x [<!ENTITY a 'b'>]><x/>", &same).is_none());
        assert_eq!(summarize(&suites, 5).failed, 1);
    }
}
