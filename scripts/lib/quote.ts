/**
 * Quoting/escaping for every format the brand scripts emit. Brand values are validated by the schema, but
 * generators still escape everything: a value that slips through must break loudly, never inject.
 */

// ── POSIX shell ────────────────────────────────────────────────────────────────────────────────────────

const SH_SAFE = /^[A-Za-z0-9@%+=:,./_-]+$/;

/** POSIX sh single-quoting; leaves obviously safe words bare so generated commands stay readable. */
export function shQuote(value: string): string {
  if (value !== '' && SH_SAFE.test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** Always quotes (for `export KEY=…` lines, where a bare value would read as inconsistent). */
export function shQuoteAlways(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** A glob where only `*` is live: every literal run is quoted, so names with spaces still expand correctly. */
export function shGlob(glob: string): string {
  return glob
    .split('*')
    .map((part) => (part === '' ? '' : shQuote(part)))
    .join('*');
}

// ── PowerShell ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * PowerShell single-quoted string. PowerShell also treats the typographic single quotes U+2018–U+201B as
 * quote characters, so those are doubled too (otherwise a brand name like `Bob’s` ends the string).
 */
export function pwshQuote(value: string): string {
  return `'${value.replace(/['\u2018\u2019\u201A\u201B]/g, (quote) => quote + quote)}'`;
}

// ── GitHub Actions $GITHUB_ENV / $GITHUB_OUTPUT ───────────────────────────────────────────────────────

/**
 * One `KEY=value` entry. Values are taken verbatim (no quoting) by the runner; multi-line values need the
 * heredoc form with a delimiter that cannot occur in the value.
 */
export function githubEnvEntry(key: string, value: string): string {
  if (!/[\r\n]/.test(value)) return `${key}=${value}`;
  let delimiter = 'BRAND_ENV_EOF';
  while (value.includes(delimiter)) delimiter += '_';
  return `${key}<<${delimiter}\n${value}\n${delimiter}`;
}

// ── XML ────────────────────────────────────────────────────────────────────────────────────────────────

/** XML 1.0 forbids C0 controls other than tab/LF/CR even as character references. */
const isXmlChar = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0;
  return code === 0x9 || code === 0xa || code === 0xd || code >= 0x20;
};

/** Text and attribute escaping (attributes are always emitted double-quoted). Illegal control characters are dropped. */
export function xmlEscape(value: string): string {
  return Array.from(value)
    .filter(isXmlChar)
    .join('')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

// ── freedesktop .desktop entries ──────────────────────────────────────────────────────────────────────

/** `string`/`localestring` value escaping (Desktop Entry Spec §4): a newline would otherwise add keys. */
export function desktopString(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('\n', '\\n')
    .replaceAll('\t', '\\t')
    .replaceAll('\r', '\\r')
    .replace(/^ /, '\\s');
}

const EXEC_RESERVED = /[\s"'\\><~|&;$*?#()`]/;

/** One Exec argument (Desktop Entry Spec "The Exec key"): quoted when it holds a reserved character. */
export function desktopExecArg(value: string): string {
  const quoted = EXEC_RESERVED.test(value) ? `"${value.replace(/["`$\\]/g, (c) => `\\${c}`)}"` : value;
  // The Exec value is itself a `string`, so the quoting backslashes get escaped once more.
  return desktopString(quoted);
}

// ── YAML ───────────────────────────────────────────────────────────────────────────────────────────────

const YAML_PLAIN = /^(?:--)?[A-Za-z_][A-Za-z0-9_./=@+-]*$/;
const YAML_KEYWORD = /^(?:true|false|yes|no|on|off|y|n|null)$/i;

/**
 * A YAML scalar: bare when unambiguous, else a double-quoted scalar (a JSON string is valid YAML), so paths
 * with spaces, `#`, `: ` or a leading indicator can never change the document structure.
 */
export function yamlScalar(value: string): string {
  return YAML_PLAIN.test(value) && !YAML_KEYWORD.test(value) ? value : JSON.stringify(value);
}
