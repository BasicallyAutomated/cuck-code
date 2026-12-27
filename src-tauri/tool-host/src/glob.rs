//! Glob patterns → regular expressions over `/`-separated relative paths (`packages/tool-host/src/lib/glob.ts`):
//! `**` any number of directories (as a whole segment), `*` any characters but `/`, `?` one, `[abc]` / `[!abc]` a
//! class, `{a,b}` alternatives (nestable). Everything else is literal.

use regex::Regex;

fn class_body(body: &str) -> String {
    let mut out = String::new();
    for char in body.chars() {
        match char {
            '/' => {}
            // Rust's class syntax gives these meaning (nested classes, set operations); JavaScript's does not.
            '\\' | '[' | '&' | '~' => {
                out.push('\\');
                out.push(char);
            }
            _ => out.push(char),
        }
    }
    out
}

fn translate(pattern: &str) -> String {
    let chars: Vec<char> = pattern.chars().collect();
    let mut out = String::new();
    let mut depth = 0usize;
    let mut i = 0;
    while i < chars.len() {
        let char = chars[i];
        match char {
            '*' => {
                if chars.get(i + 1) == Some(&'*') {
                    let at_start = i == 0 || chars[i - 1] == '/';
                    let at_end = i + 2 == chars.len() || chars.get(i + 2) == Some(&'/');
                    if at_start && at_end {
                        if i + 2 == chars.len() {
                            out.push_str(".*");
                        } else {
                            out.push_str("(?:[^/]*/)*");
                            i += 1;
                        }
                        i += 2;
                        continue;
                    }
                }
                out.push_str("[^/]*");
            }
            '?' => out.push_str("[^/]"),
            '[' => {
                let close = chars
                    .iter()
                    .skip(i + 2)
                    .position(|c| *c == ']')
                    .map(|offset| offset + i + 2);
                match close {
                    None => out.push_str("\\["),
                    Some(close) => {
                        let mut body: String = chars[i + 1..close].iter().collect();
                        let negate = body.starts_with('!') || body.starts_with('^');
                        if negate {
                            body.remove(0);
                        }
                        out.push('[');
                        if negate {
                            out.push('^');
                        }
                        out.push_str(&class_body(&body));
                        out.push(']');
                        i = close;
                    }
                }
            }
            '{' => {
                depth += 1;
                out.push_str("(?:");
            }
            '}' if depth > 0 => {
                depth -= 1;
                out.push(')');
            }
            ',' if depth > 0 => out.push('|'),
            _ => out.push_str(&regex::escape(&char.to_string())),
        }
        i += 1;
    }
    out.push_str(&")".repeat(depth));
    out
}

/// A matcher for whole root-relative paths. An unusable pattern (an empty class) matches nothing.
#[must_use]
pub fn glob_to_regex(pattern: &str) -> Regex {
    let pattern = pattern.strip_prefix("./").unwrap_or(pattern);
    Regex::new(&format!("^{}$", translate(pattern))).unwrap_or_else(|_| never())
}

fn never() -> Regex {
    Regex::new("[^\\s\\S]").expect("a regex that matches nothing")
}

/// gitignore / ripgrep `--glob` style: a pattern without `/` matches a file's name at any depth; with one, the
/// path from the base.
#[derive(Debug, Clone)]
pub struct PathGlob {
    regex: Regex,
    anchored: bool,
}

impl PathGlob {
    #[must_use]
    pub fn new(pattern: &str) -> Self {
        let anchored = pattern.contains('/');
        let source = if anchored {
            pattern.strip_prefix('/').unwrap_or(pattern)
        } else {
            pattern
        };
        Self {
            regex: glob_to_regex(source),
            anchored,
        }
    }

    #[must_use]
    pub fn matches(&self, rel: &str) -> bool {
        if self.anchored {
            self.regex.is_match(rel)
        } else {
            self.regex.is_match(rel.rsplit('/').next().unwrap_or(rel))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn globs_match_like_the_typescript_reference() {
        let ts = glob_to_regex("**/*.ts");
        assert!(ts.is_match("src/a.ts"));
        assert!(ts.is_match("a.ts"));
        assert!(!ts.is_match("src/a.tsx"));
        assert!(glob_to_regex("src/**").is_match("src/a/b.ts"));
        assert!(glob_to_regex("{README,dup}.*").is_match("dup.txt"));
        assert!(!glob_to_regex("{README,dup}.*").is_match("src/dup.txt"));
        assert!(glob_to_regex("[!a]b").is_match("cb"));
        assert!(!glob_to_regex("[!a]b").is_match("ab"));
        assert!(glob_to_regex("a?c").is_match("abc"));
        assert!(glob_to_regex("a[b").is_match("a[b"));
        assert!(glob_to_regex("a+b(c)").is_match("a+b(c)"));
    }

    #[test]
    fn path_globs_match_names_unless_anchored() {
        assert!(PathGlob::new(".env*").matches("app/.env.local"));
        assert!(PathGlob::new("secrets/**").matches("secrets/a/b.pem"));
        assert!(!PathGlob::new("secrets/**").matches("app/secrets/a"));
        assert!(PathGlob::new("*.ts").matches("src/a.ts"));
    }
}
