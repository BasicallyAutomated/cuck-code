/**
 * brand-audit (part of `pnpm brand:check`) — fails when the active brand leaks outside the brand file.
 *
 * Brand literals: the identity strings (app name and its lowercase/compacted spellings, slug/kebab name,
 * identifier, publisher, homepage host and its subdomains, the project data folder `projectFolderOf` names: product
 * code reads it from the brand, never spells it), every distinctive color literal (as hex with or
 * without an alpha suffix, as rgb() channels, and in its own spelling) and the font families of the active
 * brand. They may only appear in:
 *   - brand/** and the active brand file (BRAND_FILE / --brand) with its assets/ directory;
 *   - what scripts/.brand-sync.manifest.json lists as generated (whole files, brand-owned JSON keys,
 *     `<!-- brand:<name>:start/end -->` regions) — `brand-sync --check` diffs exactly those, so they cannot
 *     drift. The GENERATED header alone exempts nothing: a header is one comment line anyone can paste;
 *   - pnpm-lock.yaml, the licence files generated from the lockfiles (every artifact's notices, scripts/lib/notices.ts,
 *     and licenses/crates.json: third-party names and texts, a font package's family included; `pnpm check:licenses`
 *     regenerates them, so they cannot drift) and binary files;
 *   - fenced code blocks in docs/**.md preceded by a `<!-- brand-example -->` line (an unclosed one is a finding);
 *   - the project's own records (scripts/lib/project-records.ts): its licence and notice, which name the project and its
 *     copyright holder, and its private build ledger and plans, which never go into a public release snapshot;
 *   - the declaration lines of the wire-schema ids the paired hub plugin shares (PROTOCOL_LITERALS, each with its
 *     reason): a protocol contract, kept through a rebrand.
 *
 * Personal identifiers (the original author's names, hosts and LAN addresses) fail anywhere outside docs/** and
 * the project's records, in file contents and in file paths, including brand/** and generated files.
 *
 * Scans every git-tracked file plus untracked, non-ignored files (so a leak fails before it is committed). Each
 * finding says how to fix it (`fixHint`): made-up mock data that collides with the new name is renamed, copy says
 * `{appName}`, code reads the brand or a token.
 *
 * Also warns (never fails) when custom brand art (`assets.iconSvg`, `logoSvg`, `logoDarkSvg`) uses a colour that is
 * not in the brand's palette: art keeps its own colours through a colour rebrand (`assetColorWarnings`).
 *
 * Usage: node scripts/brand-audit.ts [--brand <file>] [--root <dir>]
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { BrandConfig } from '../brand/types.ts';
import { mustParseColor, parseColor, toHex, type Rgba } from '../tools/vite-plugin-brand/color.ts';
import { brandAssetsDir } from '../tools/vite-plugin-brand/load-brand.ts';
import { projectFolderOf } from '../brand/derive.ts';
import { brandNames } from './lib/brand-names.ts';
import { findRegion } from './lib/generated.ts';
import { deleteKey, parseJsonObject, type JsonObject, type JsonValue } from './lib/json-keys.ts';
import { auditAffiliation } from './brand-affiliation.ts';
import { loadBrand } from './lib/load-brand.ts';
import { MANIFEST_PATH, readManifest, type BrandSyncManifest } from './lib/manifest.ts';
import { NOTICES_ARTIFACTS } from './lib/notices.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { isProjectRecord } from './lib/project-records.ts';

export interface Needle {
  readonly label: string;
  /** The literal being hunted (for dedupe and the minimum-length rule). */
  readonly value: string;
  readonly pattern: RegExp;
}

export interface AuditFinding {
  readonly file: string;
  /** 1-based; 0 means the finding is in the file's path, not its content. */
  readonly line: number;
  readonly label: string;
  readonly match: string;
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Stored reversed so this file (and its tests) never contain the words they hunt for: the audit has no
 * self-exemption, and a plain list here would fail the very check it implements.
 */
const PERSONAL_REVERSED = ['enoetavirp', 'owtetavirp', 'eerhtetavirp', 'ruofetavirp', 'evifetavirp'] as const;
export const PERSONAL_WORDS: readonly string[] = PERSONAL_REVERSED.map((word) => Array.from(word).reverse().join(''));
export const PERSONAL_PATTERN = new RegExp(
  `${PERSONAL_WORDS.map(escapeRegExp).join('|')}|${String.raw`192\.168\.`}`,
  'i',
);

/** RFC 2606/6761 names: placeholders that tests and docs use legitimately, never a real brand's identity. */
const RESERVED_HOST = /(?:^|\.)(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/i;

/**
 * Hosts many projects share: the host itself identifies nobody (hunting `github.com` would flag every
 * dependency URL), so for these the brand's identity is the first path segment (the org or user).
 */
const SHARED_HOSTS: ReadonlySet<string> = new Set([
  'github.com',
  'gitlab.com',
  'codeberg.org',
  'bitbucket.org',
  'sourceforge.net',
]);

/**
 * CSS generic families and the vendor system-font aliases. A brand with `source: { kind: 'system' }` may
 * legitimately name one as its family, but they identify no brand and appear in every fallback stack.
 */
const GENERIC_FONT_FAMILIES: ReadonlySet<string> = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
  '-apple-system',
  'blinkmacsystemfont',
]);

const MIN_NEEDLE_LENGTH = 3;
/** Case-insensitive compacted app names shorter than this collide with ordinary words too often. */
const MIN_COMPACT_NAME_LENGTH = 6;
/** `<Name> Variable` → also hunt `<Name>`, unless what is left is too short to be distinctive. */
const MIN_BASE_FAMILY_LENGTH = 4;

/** Word-bounded: `Acme` must not match inside `Acmeist`. */
function wordNeedle(label: string, value: string, flags = 'u'): Needle {
  return { label, value, pattern: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`, flags) };
}

/**
 * The compacted name, except as an npm scope (`@acmecode/sdk`): the scope is the project's package identity, which
 * every host of the packages keeps through a rebrand of the product, so it is not a brand leak.
 */
function compactNeedle(value: string, projectFolder: string): Needle {
  // When the project data folder is the compact name behind a dot (`.acmecode`), that spelling is the folder's own
  // needle's to judge (a path is a leak, a naming style's key is not), so it is not also an app-name finding.
  const folderShaped = projectFolder.toLowerCase() === `.${value.toLowerCase()}` ? '.' : '';
  return {
    label: 'app name',
    value,
    pattern: new RegExp(
      `(?<![\\p{L}\\p{N}@${escapeRegExp(folderShaped)}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`,
      'iu',
    ),
  };
}

/** Dotted names: `a.b.c` must not match inside `x.a.b.c` (a different host/identifier). */
function dottedNeedle(label: string, value: string): Needle {
  return { label, value, pattern: new RegExp(`(?<![\\p{L}\\p{N}.-])${escapeRegExp(value)}(?![\\p{L}\\p{N}-])`, 'iu') };
}

/**
 * The project data folder as a path segment (`.acme`, not `.acmecode` or `.acme-code`): product code, tests, scripts
 * and docs derive it from the brand (`projectFolderOf`), so a rebrand renames it everywhere at once. Only the two
 * shapes a folder takes in code are hunted: followed by a slash (`.acme/plans`), or as a quoted segment before another quoted one
 * (`path.join(root, '.acme', 'sync')`). Anything else (`.acme` as a naming style's key, `'.acme')`) is another use.
 */
function projectFolderNeedle(folder: string): Needle {
  const name = escapeRegExp(folder);
  return {
    label: 'project folder',
    value: folder,
    pattern: new RegExp(`(?<![\\p{L}\\p{N}])${name}(?=/)|['"\`]${name}['"\`]\\s*,\\s*['"\`][\\w$]`, 'iu'),
  };
}

/** A host and its subdomains (`api.acme.io`), but not lookalikes (`notacme.io`, `acme.iox`, `my-acme.io`). */
function hostNeedle(label: string, host: string): Needle {
  return {
    label,
    value: host,
    pattern: new RegExp(`(?<![\\p{L}\\p{N}-])${escapeRegExp(host)}(?![\\p{L}\\p{N}-])`, 'iu'),
  };
}

function homepageNeedles(homepage: string): Needle[] {
  let url: URL;
  try {
    url = new URL(homepage);
  } catch {
    return [];
  }
  const host = url.hostname.replace(/^www\./i, '').toLowerCase();
  if (host === '' || RESERVED_HOST.test(host)) return [];
  if (SHARED_HOSTS.has(host)) {
    const owner = url.pathname.split('/').find((segment) => segment !== '');
    return owner === undefined ? [] : [hostNeedle('homepage', `${host}/${owner}`)];
  }
  return [hostNeedle('homepage host', host)];
}

const isAchromaticExtreme = (c: Rgba): boolean => {
  const channels = [c.r, c.g, c.b].map((v) => Math.round(v * 255));
  return channels.every((v) => v === 0) || channels.every((v) => v === 255);
};

function colorNeedles(literal: string): Needle[] {
  let parsed: Rgba;
  try {
    parsed = mustParseColor(literal);
  } catch {
    return [];
  }
  // Pure black/white (any alpha) and `transparent` identify no brand and are everywhere (lint-rule tests).
  if (isAchromaticExtreme(parsed) || parsed.a === 0) return [];
  const label = `brand color ${literal}`;
  const needles: Needle[] = [];
  // The normalized hex (what generated CSS contains) plus the literal's own hex spelling; an opaque 6-digit
  // form also matches with any alpha suffix (`#rrggbbaa` is the same brand color). Derived 3-digit forms are
  // not hunted: `#345` is as likely an issue number as a color.
  const hexForms = new Set([
    toHex(parsed).slice(1),
    ...(literal.startsWith('#') ? [literal.slice(1).toLowerCase()] : []),
  ]);
  for (const form of hexForms) {
    const alpha = form.length === 6 ? '(?:[0-9a-f]{2})?' : '';
    needles.push({ label, value: `#${form}`, pattern: new RegExp(`#${form}${alpha}(?![0-9a-f])`, 'i') });
  }
  // The same channels spelled as rgb()/rgba(), legacy commas or modern spaces, any alpha.
  const channel = (v: number): string => String(Math.round(v * 255));
  const [r, g, b] = [channel(parsed.r), channel(parsed.g), channel(parsed.b)];
  const sep = String.raw`(?:\s*,\s*|\s+)`;
  needles.push({
    label,
    value: `rgb(${r} ${g} ${b})`,
    pattern: new RegExp(String.raw`rgba?\(\s*${r}${sep}${g}${sep}${b}\s*(?:[,/][^)]*)?\)`, 'i'),
  });
  if (!literal.startsWith('#')) {
    // Functional notation (hsl, oklch, …): tolerate spacing differences (`hsl(1 2% 3%)` vs `hsl( 1  2% 3% )`).
    const flexible = literal
      .trim()
      .split(/\s+/)
      .map(escapeRegExp)
      .join(String.raw`\s+`)
      .replaceAll(String.raw`\(`, String.raw`\(\s*`)
      .replaceAll(String.raw`\)`, String.raw`\s*\)`);
    needles.push({ label, value: literal, pattern: new RegExp(flexible, 'i') });
  }
  return needles;
}

function fontNeedles(family: string): Needle[] {
  const trimmed = family.trim();
  if (GENERIC_FONT_FAMILIES.has(trimmed.toLowerCase())) return [];
  const needles = [wordNeedle('font family', trimmed, 'iu')];
  // Variable-font packages declare `<Name> Variable`; a hand-written stack usually spells just `<Name>`.
  // Case-sensitive and hyphen-bounded: lowercase `inter` is the font package path or a word (`inter-process`).
  const base = trimmed.replace(/\s+Variable$/i, '');
  if (base !== trimmed && base.length >= MIN_BASE_FAMILY_LENGTH) {
    needles.push({
      label: 'font family',
      value: base,
      pattern: new RegExp(`(?<![\\p{L}\\p{N}-])${escapeRegExp(base)}(?![\\p{L}\\p{N}-])`, 'u'),
    });
  }
  return needles;
}

const COLOR_FUNCTION = /(?:rgba?|hsla?|hwb|oklab|oklch)\([^()]*\)|#[0-9a-f]{3,8}\b/gi;

/** Every needle for the active brand. */
export function brandNeedles(brand: BrandConfig): Needle[] {
  const names = brandNames(brand);
  // App name and publisher are matched case-sensitively: a short app name ("Chat") must not flag every "chat"
  // in a chat client. The lowercase spellings leaks actually take (db names, URL schemes, image tags) are
  // covered by the compacted name and the slug — only for multi-word names, where neither is a plain word.
  const needles: Needle[] = [wordNeedle('app name', names.appName), wordNeedle('publisher', brand.app.publisher)];
  const multiWord = names.slug.includes('-');
  if (multiWord) {
    needles.push(wordNeedle('slug', names.slug, 'iu'), wordNeedle('package name', names.pkgName, 'iu'));
    const compact = names.slug.replaceAll('-', '');
    if (compact.length >= MIN_COMPACT_NAME_LENGTH) needles.push(compactNeedle(compact, projectFolderOf(brand.app)));
  } else {
    // A one-word slug is the lowercased app name: case-insensitive would equal hunting an English word.
    needles.push(wordNeedle('slug', names.slug), wordNeedle('package name', names.pkgName));
  }
  needles.push(dottedNeedle('identifier', names.identifier), ...homepageNeedles(brand.app.homepage));
  needles.push(projectFolderNeedle(projectFolderOf(brand.app)));

  const { syntax, chart, ...roles } = brand.color;
  const colorLiterals = new Set<string>();
  // An echo (`keyword: 'accent'`) names a role whose literals are already in `roles`.
  const ownPairs = [...Object.values(syntax), ...Object.values(chart)].filter((pair) => typeof pair !== 'string');
  for (const pair of [...Object.values(roles), ...ownPairs]) {
    colorLiterals.add(pair.light);
    colorLiterals.add(pair.dark);
  }
  for (const shadow of Object.values(brand.shadow)) {
    for (const value of [shadow.light, shadow.dark])
      for (const match of value.matchAll(COLOR_FUNCTION)) colorLiterals.add(match[0]);
  }
  for (const literal of colorLiterals) needles.push(...colorNeedles(literal));

  for (const role of Object.values(brand.typography.fonts)) needles.push(...fontNeedles(role.family));

  // Dedupe (slug and package name coincide today) and drop needles too short to be meaningful.
  const seen = new Set<string>();
  return needles.filter((needle) => {
    const key = needle.pattern.source + needle.pattern.flags;
    if (seen.has(key) || needle.value.length < MIN_NEEDLE_LENGTH) return false;
    seen.add(key);
    return true;
  });
}

// ── Files ──────────────────────────────────────────────────────────────────────────────────────────────

export function listRepoFiles(root: string): string[] {
  let out: string;
  try {
    out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    // The audit is defined over the repository's files; without git there is no trustworthy file list.
    throw new Error(`brand-audit needs a git work tree at ${root} (git ls-files failed)`, { cause: error });
  }
  return [...new Set(out.split('\0').filter((file) => file !== ''))].sort();
}

const BINARY_EXTENSIONS =
  /\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|woff2?|ttf|otf|eot|pdf|zip|gz|tgz|xz|zst|bz2|7z|wasm|mp[34]|webm|ogg|wav|flac|dmg|exe|msi|deb|rpm|flatpak|so|dylib|dll|a|o)$/i;

function readTextFile(file: string): string | undefined {
  if (BINARY_EXTENSIONS.test(file)) return undefined;
  let buffer: Buffer;
  try {
    if (!statSync(file).isFile()) return undefined;
    buffer = readFileSync(file);
  } catch {
    return undefined; // tracked but deleted in the worktree
  }
  if (buffer.subarray(0, 8000).includes(0)) return undefined;
  return buffer.toString('utf8');
}

export const BRAND_EXAMPLE_MARKER = '<!-- brand-example -->';

export interface BrandExamples {
  /** Line numbers (1-based) inside fenced blocks marked with a preceding `<!-- brand-example -->` line. */
  readonly lines: ReadonlySet<number>;
  /** Marker lines whose fence never closes: they exempt nothing (else the rest of the doc would be exempt). */
  readonly unclosed: readonly number[];
}

export function brandExamples(text: string): BrandExamples {
  const lines = new Set<number>();
  const unclosed: number[] = [];
  const source = text.split('\n');
  for (let i = 0; i < source.length; i++) {
    if (source[i]?.trim() !== BRAND_EXAMPLE_MARKER) continue;
    let open = i + 1;
    while (open < source.length && source[open]?.trim() === '') open++;
    const fence = /^\s*(`{3,}|~{3,})/.exec(source[open] ?? '')?.[1];
    if (fence === undefined) continue;
    let close = open + 1;
    while (close < source.length && !(source[close] ?? '').trim().startsWith(fence)) close++;
    if (close >= source.length) {
      unclosed.push(i + 1);
      continue;
    }
    for (let line = open; line <= close; line++) lines.add(line + 1);
    i = close;
  }
  return { lines, unclosed };
}

function regionLines(text: string, regions: readonly string[]): Set<number> {
  const skipped = new Set<number>();
  for (const name of regions) {
    const bounds = findRegion(text, name);
    if (!bounds) continue;
    const first = text.slice(0, bounds.innerStart).split('\n').length;
    const last = text.slice(0, bounds.innerEnd).split('\n').length;
    for (let line = first; line <= last; line++) skipped.add(line);
  }
  return skipped;
}

/** One finding per line and label: a color hunted as hex, rgb() and its own spelling is still one leak. */
function scanLines(file: string, text: string, needles: readonly Needle[], skip: ReadonlySet<number>): AuditFinding[] {
  const findings: AuditFinding[] = [];
  text.split('\n').forEach((content, index) => {
    if (skip.has(index + 1)) return;
    const labels = new Set<string>();
    for (const needle of needles) {
      if (labels.has(needle.label)) continue;
      const match = needle.pattern.exec(content);
      if (!match) continue;
      labels.add(needle.label);
      findings.push({ file, line: index + 1, label: needle.label, match: match[0] });
    }
  });
  return findings;
}

/** Partially generated JSON: scan everything except the brand-owned keys. */
function scanJsonWithoutOwnedKeys(
  file: string,
  text: string,
  keys: readonly (readonly string[])[],
  needles: readonly Needle[],
): AuditFinding[] {
  let doc: JsonObject;
  try {
    doc = parseJsonObject(text, file);
  } catch {
    return scanLines(file, text, needles, new Set());
  }
  for (const key of keys) deleteKey(doc, key);
  const findings: AuditFinding[] = [];
  const lines = text.split('\n');
  const visit = (value: JsonValue): void => {
    const strings = typeof value === 'string' ? [value] : [];
    if (Array.isArray(value)) value.forEach(visit);
    else if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        strings.push(key);
        visit(inner);
      }
    }
    for (const candidate of strings) {
      const labels = new Set<string>();
      for (const needle of needles) {
        if (labels.has(needle.label)) continue;
        const match = needle.pattern.exec(candidate);
        if (!match) continue;
        labels.add(needle.label);
        const encoded = JSON.stringify(candidate);
        const line = lines.findIndex((l) => l.includes(encoded)) + 1;
        findings.push({ file, line: Math.max(line, 1), label: needle.label, match: match[0] });
      }
    }
  };
  visit(doc);
  return findings;
}

/**
 * Repo-relative (posix) predicate for the brand's own files: brand/** always, plus the active brand file and
 * the assets/ directory beside it when BRAND_FILE / --brand points elsewhere inside the repo.
 */
export function brandOwnedFiles(root: string, brandFile?: string): (posix: string) => boolean {
  let file: string | undefined;
  let assets: string | undefined;
  if (brandFile !== undefined) {
    const relative = path.relative(path.resolve(root), path.resolve(brandFile));
    if (relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      file = relative.split(path.sep).join('/');
      const dir = path.posix.dirname(file);
      assets = dir === '.' ? 'assets/' : `${dir}/assets/`;
    }
  }
  return (posix) => posix.startsWith('brand/') || posix === file || (assets !== undefined && posix.startsWith(assets));
}

/** Third-party data derived from the lockfiles: package names and licence texts, never the brand's own literals. */
const LOCKFILE_DATA: ReadonlySet<string> = new Set([
  'pnpm-lock.yaml',
  ...NOTICES_ARTIFACTS.map((artifact) => artifact.file),
  'licenses/crates.json',
]);

/** One wire-schema id the paired hub plugin shares with the SDK: see PROTOCOL_LITERALS. */
export interface ProtocolLiteral {
  /** Repo-relative (posix) file that declares it. */
  readonly file: string;
  /** The exported constant whose declaration line is exempt (`export const <constant> = '<word>.<id>';`). */
  readonly constant: string;
  readonly reason: string;
}

const PROTOCOL_REASON =
  'a wire-schema id the paired hub plugin vendors verbatim (packages/sdk/src/hub): a protocol contract, not the ' +
  "product's name; renaming it breaks the plugin pairing, so a rebrand keeps it (decided 2026-11-18)";

/**
 * Wire-schema ids shared with the paired hub plugin. They carry the original app name as a namespace, and the
 * plugin side reads them byte for byte, so they are a protocol contract that outlives any rebrand. Only the named
 * constant's own declaration line is exempt, and only when it is exactly `export const <constant> = '<word>.<id>';`:
 * the same literal anywhere else (another line, another constant, a comment) is still a finding.
 */
export const PROTOCOL_LITERALS: readonly ProtocolLiteral[] = [
  { file: 'packages/sdk/src/hub/spend.ts', constant: 'HUB_SPEND_SCHEMA', reason: PROTOCOL_REASON },
  { file: 'packages/sdk/src/hub/insight.ts', constant: 'HUB_INSIGHT_SCHEMA', reason: PROTOCOL_REASON },
  { file: 'packages/sdk/src/hub/insight.ts', constant: 'HUB_ATTENTION_SCHEMA', reason: PROTOCOL_REASON },
  { file: 'packages/sdk/src/hub/app-link/work.ts', constant: 'APP_LINK_WORK_DONE_SCHEMA', reason: PROTOCOL_REASON },
];

/** Lines of `text` (1-based) that declare one of `file`'s protocol literals. */
export function protocolLines(file: string, text: string, literals: readonly ProtocolLiteral[]): Set<number> {
  const constants = new Set(literals.filter((literal) => literal.file === file).map((literal) => literal.constant));
  const lines = new Set<number>();
  if (constants.size === 0) return lines;
  text.split('\n').forEach((content, index) => {
    const declared = /^export const ([A-Z][A-Z0-9_]*) = '[a-z0-9]+\.[a-z0-9-]+';$/.exec(content);
    if (declared?.[1] !== undefined && constants.has(declared[1])) lines.add(index + 1);
  });
  return lines;
}

export interface AuditOptions {
  readonly root: string;
  readonly brand: BrandConfig;
  /** Absolute path of the active brand module: it and its assets/ are exempt like brand/**. */
  readonly brandFile?: string;
  /** Repo-relative files to scan (default: git-tracked + untracked non-ignored). */
  readonly files?: readonly string[];
  readonly manifest?: BrandSyncManifest;
}

export function auditRepo(options: AuditOptions): AuditFinding[] {
  const { root } = options;
  const files = options.files ?? listRepoFiles(root);
  const manifest = options.manifest ?? readManifest(root);
  const needles = brandNeedles(options.brand);
  const isBrandOwned = brandOwnedFiles(root, options.brandFile);
  const personal: Needle[] = [
    { label: 'personal identifier', value: PERSONAL_PATTERN.source, pattern: PERSONAL_PATTERN },
  ];
  const findings: AuditFinding[] = [];

  for (const file of files) {
    const posix = file.split(path.sep).join('/');
    if (isProjectRecord(posix)) continue;
    const inDocs = posix.startsWith('docs/');
    // Paths first: a personal name in a file name ships too, and binary files have no text to scan.
    const inPath = inDocs ? null : PERSONAL_PATTERN.exec(posix);
    if (inPath) findings.push({ file: posix, line: 0, label: 'personal identifier in path', match: inPath[0] });

    const text = readTextFile(path.join(root, file));
    if (text === undefined) continue;

    if (!inDocs) findings.push(...scanLines(posix, text, personal, new Set()));

    if (isBrandOwned(posix) || LOCKFILE_DATA.has(posix) || posix === MANIFEST_PATH) continue;
    const ownership = manifest.files[posix];
    if (ownership && 'whole' in ownership) continue;
    if (ownership && 'keys' in ownership) {
      findings.push(...scanJsonWithoutOwnedKeys(posix, text, ownership.keys, needles));
      continue;
    }
    const skip = ownership && 'regions' in ownership ? regionLines(text, ownership.regions) : new Set<number>();
    for (const line of protocolLines(posix, text, PROTOCOL_LITERALS)) skip.add(line);
    if (inDocs && posix.endsWith('.md')) {
      const examples = brandExamples(text);
      for (const line of examples.lines) skip.add(line);
      for (const line of examples.unclosed) {
        findings.push({ file: posix, line, label: 'unclosed brand-example fence', match: BRAND_EXAMPLE_MARKER });
      }
    }
    findings.push(...scanLines(posix, text, needles, skip));
  }
  return findings;
}

// ── How to fix a finding ───────────────────────────────────────────────────────────────────────────

const IDENTITY_LABELS: ReadonlySet<string> = new Set([
  'app name',
  'publisher',
  'slug',
  'package name',
  'identifier',
  'homepage',
  'homepage host',
]);

const DOC_HINT =
  'write a placeholder (Acme, com.example.app), or mark a deliberate example: a `<!-- brand-example -->` line ' +
  'right before its fenced block';

/** One line telling whoever reads a finding how to fix it, by what leaked and where. */
export function fixHint(finding: Pick<AuditFinding, 'file' | 'label'>): string {
  const { file, label } = finding;
  if (label === 'personal identifier' || label === 'personal identifier in path') {
    return "remove it: the original author's names, hosts and LAN addresses never ship (only docs/ may name them)";
  }
  if (label === 'unclosed brand-example fence') return 'close the fenced block that follows the marker';
  if (file.startsWith('docs/') || file.endsWith('.md')) return DOC_HINT;
  const inMocks = file.startsWith('src/mocks/') || file.startsWith('tests/fixtures/');
  const inTests = file.startsWith('tests/') || /\.(?:test|spec)\.tsx?$/.test(file);
  const isCss = file.endsWith('.css');
  if (label === 'project folder') {
    return (
      'derive the project data folder from the brand (`projectFolderOf(brand.app)` in brand/derive.ts; a server reads ' +
      'config PROJECT_FOLDER, the runtime takes `dataFolder`): never spell it, in code, tests or docs'
    );
  }
  if (IDENTITY_LABELS.has(label)) {
    if (inMocks) {
      return 'made-up mock data that happens to match the brand: rename it in the mock (any other invented name)';
    }
    if (inTests) return "read it from the brand under test ('#brand', tests/e2e/brand.ts), or use another made-up name";
    if (file.startsWith('src/copy/') && label === 'app name') {
      return "write `{appName}` in the copy text: t() fills in the brand's name";
    }
    return (
      "read it from the brand (`brand.app.*` via '#brand'; `brandNames()` in scripts), or regenerate the file " +
      'with `pnpm brand:sync` if the brand owns it'
    );
  }
  if (label.startsWith('brand color')) {
    if (isCss) return 'use the colour token (`var(--color-<role>)`) instead of the literal';
    if (inMocks || inTests) return 'use another colour, or read it from the brand under test';
    return 'use a colour token (`var(--color-<role>)`) in CSS, or read the colour from the brand';
  }
  if (label === 'font family') {
    return isCss
      ? 'use the font token (`var(--font-sans)`, `--font-mono`, `--font-display`)'
      : 'read it from `brand.typography.fonts`';
  }
  return 'move the value into the brand file and read it from there';
}

// ── Custom art and the palette ──────────────────────────────────────────────────────────────────────

/** Every colour the brand's palette holds (roles, syntax and chart pairs), as opaque `#rrggbb`. */
export function paletteColors(brand: BrandConfig): Set<string> {
  const { syntax, chart, ...roles } = brand.color;
  const pairs = [...Object.values(roles), ...Object.values(syntax), ...Object.values(chart)].filter(
    (pair) => typeof pair !== 'string',
  );
  const out = new Set<string>();
  for (const pair of pairs) {
    for (const value of [pair.light, pair.dark]) {
      const parsed = parseColor(value);
      if (parsed.ok) out.add(toHex({ ...parsed.color, a: 1 }));
    }
  }
  return out;
}

/** The colours an SVG paints with that the palette does not hold (pure black and white are never flagged). */
export function offPaletteColors(svg: string, palette: ReadonlySet<string>): string[] {
  const off = new Set<string>();
  for (const match of svg.matchAll(COLOR_FUNCTION)) {
    const parsed = parseColor(match[0]);
    if (!parsed.ok || parsed.color.a === 0 || isAchromaticExtreme(parsed.color)) continue;
    const hex = toHex({ ...parsed.color, a: 1 });
    if (!palette.has(hex)) off.add(hex);
  }
  return [...off];
}

/**
 * One warning per custom art file (`assets.*`) that uses colours outside the palette: art keeps its own colours,
 * so after a colour rebrand it still wears the old ones. `readAsset` returns undefined for a missing file.
 */
export function assetColorWarnings(
  brand: BrandConfig,
  readAsset: (file: string) => string | undefined,
  assetsDir = 'brand/assets',
): string[] {
  const palette = paletteColors(brand);
  const warnings: string[] = [];
  for (const [field, file] of Object.entries(brand.assets)) {
    if (typeof file !== 'string') continue;
    const svg = readAsset(file);
    if (svg === undefined) continue;
    const off = offPaletteColors(svg, palette);
    if (off.length === 0) continue;
    warnings.push(
      `assets.${field} (${assetsDir}/${file}) uses ${off.join(', ')}, not in this brand's palette: art keeps its own colours ` +
        `through a rebrand. Update the art to the new palette, or remove assets.${field} from the brand file to ` +
        'use the generated mark (drawn in the brand colours). See docs/rebranding.md#icons.',
    );
  }
  return warnings;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { brand: { type: 'string' }, root: { type: 'string' } }, strict: true });
  const loaded = await loadBrand(values.brand);
  const root = path.resolve(values.root ?? REPO_ROOT);
  let findings: AuditFinding[];
  try {
    findings = auditRepo({ root, brand: loaded.brand, brandFile: loaded.file });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  const assets = brandAssetsDir(loaded.file);
  const shown = path.relative(root, assets).split(path.sep).join('/');
  for (const warning of assetColorWarnings(loaded.brand, (file) => readTextFile(path.join(assets, file)), shown)) {
    console.warn(`brand-audit: warning: ${warning}`);
  }
  const affiliation = auditAffiliation(root);
  if (affiliation.length > 0) {
    console.error(
      `brand-audit: ${String(affiliation.length)} affiliation finding(s) (docs: scripts/brand-affiliation.ts):`,
    );
    for (const f of affiliation) console.error(`  ${f.file}:${String(f.line)}: ${f.rule} "${f.match}"`);
    console.error(
      'Say what the product runs ("runs Claude Code"), never that it is, or comes from, Claude Code or Anthropic.',
    );
    process.exit(1);
  }
  if (findings.length === 0) {
    console.log('brand-audit: no brand literals or personal identifiers outside allowed files.');
    return;
  }
  console.error(`brand-audit: ${String(findings.length)} finding(s), each with how to fix it:`);
  for (const f of findings) {
    console.error(`  ${f.line === 0 ? f.file : `${f.file}:${String(f.line)}`}: ${f.label} "${f.match}"`);
    console.error(`      fix: ${fixHint(f)}`);
  }
  console.error(
    'Brand values belong in the brand file (read them via #brand or generated tokens). Only what brand-sync ' +
      `lists in ${MANIFEST_PATH} is exempt; a GENERATED header alone exempts nothing.`,
  );
  process.exit(1);
}

if (import.meta.main) await main();
