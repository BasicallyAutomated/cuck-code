/**
 * licenses — the licence gate and the third-party notices the app ships (docs/licensing.md).
 *
 *   pnpm check:licenses   node scripts/licenses.ts --check   (part of check:static)
 *   pnpm licenses:gen     node scripts/licenses.ts           rewrites every artifact's notices (and
 *                                                            licenses/crates.json, from cargo, when needed)
 *   pnpm licenses:report  node scripts/licenses.ts --report  the inventory: packages per licence, shipped and dev
 *
 * What it judges, against config/licenses.ts:
 *  - npm: every installed package (node_modules/.pnpm, pnpm's isolated layout; pnpm-workspace.yaml installs the
 *    darwin/win32 binaries too, so every platform we ship is on disk). Shipped = what the `dependencies` of a shipped
 *    artifact's package reach (dependencies, optional and peer dependencies, resolved the way Node resolves them;
 *    the artifacts are NOTICES_ARTIFACTS in scripts/lib/notices.ts: the app, the reference backend); dev = the rest.
 *  - Rust: every crates.io crate in src-tauri/Cargo.lock, all judged as shipped, from licenses/crates.json — a
 *    snapshot `licenses:gen` takes with `cargo metadata` (licence, authors, licence files), so the check runs
 *    without a Rust toolchain. The check fails when Cargo.lock and the snapshot list different crates.
 *  - The bundled assets that are not packages (config/licenses.ts ASSETS).
 * A licence is an SPDX expression (scripts/lib/spdx.ts): `MIT OR Apache-2.0` passes when either side does, and the
 * notices name the licence used (the cheapest by PREFERRED). Every problem prints package → licence → why → what
 * to do. Unused exceptions and overrides fail too, so the policy never keeps entries nobody needs.
 *
 * The notices are per artifact: each lists what that artifact ships, no more. The app's
 * (licenses/THIRD-PARTY-NOTICES.txt: its npm packages, the crates and the assets) and the reference backend's (its
 * own file, which its image carries) list every package with its licence and the licence and copyright files it
 * ships (only the ones for the licence used, when it offers a choice; NOTICE files always), identical texts printed
 * once; a package without any file gets the canonical text from licenses/texts/ with its authors. Vite copies the
 * app's into every build as /licenses.txt, Tauri bundles it next to the app, and Settings › About shows it. `--check` fails when a notices file is not exactly what this script would write.
 *
 * Why not an existing checker: license-checker reads npm's layout and is unmaintained; the maintained forks pull in
 * dozens of packages (each one more supply chain, under the 7-day pnpm policy); `pnpm licenses list` reports but has
 * no policy. This file and scripts/lib/spdx.ts are the whole tool.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  ASSETS,
  BANNED_REGISTRIES,
  BANNED,
  DENY,
  EXCEPTIONS,
  OVERRIDES,
  PACKAGE_RULES,
  PREFERRED,
  REVIEW,
  SHIPPED_ALLOW,
  type BannedPackage,
  type BundledAsset,
  type PackageRule,
  type Ecosystem,
  type LicenceException,
  type LicenceOverride,
  type Scope,
} from '../config/licenses.ts';
import { DEFAULT_LOCK, parseCargoLock } from './check-crate-age.ts';
import { formatForRepo } from './lib/format.ts';
import { REPO_ROOT, toPosix } from './lib/paths.ts';
import { cheapestChoice, parseSpdx, SpdxParseError, termsOf } from './lib/spdx.ts';

export { APP_NOTICES, NOTICES_ARTIFACTS, NOTICES_FILE, type NoticesArtifact } from './lib/notices.ts';
import { APP_NOTICES, NOTICES_ARTIFACTS, type NoticesArtifact } from './lib/notices.ts';
export const CRATES_FILE = 'licenses/crates.json';
export const TEXTS_DIR = 'licenses/texts';
const CARGO_MANIFEST = 'src-tauri/Cargo.toml';
const DOCS = 'docs/licensing.md';

// ── Policy ──────────────────────────────────────────────────────────────────────────────────────────

export interface Policy {
  readonly allow: readonly string[];
  readonly review: typeof REVIEW;
  readonly deny: typeof DENY;
  readonly exceptions: readonly LicenceException[];
  readonly overrides: readonly LicenceOverride[];
  readonly preferred: readonly string[];
  /** Rules about packages themselves, judged before their licence (config/licenses.ts PACKAGE_RULES). */
  readonly packageRules?: readonly PackageRule[];
  /** Refused by name, before any licence is read (config/licenses.ts BANNED). */
  readonly banned: readonly BannedPackage[];
}

export const POLICY: Policy = {
  allow: SHIPPED_ALLOW,
  review: REVIEW,
  deny: DENY,
  exceptions: EXCEPTIONS,
  overrides: OVERRIDES,
  preferred: PREFERRED,
  packageRules: PACKAGE_RULES,
  banned: BANNED,
};

export interface Dependency {
  readonly ecosystem: Ecosystem | 'asset';
  readonly name: string;
  readonly version: string;
  readonly scope: Scope;
  /** The licence as declared (package.json `license`, Cargo.toml `license`); undefined when there is none. */
  readonly declared: string | undefined;
  /** A shipped npm package: the ids of the artifacts that ship it (NOTICES_ARTIFACTS). */
  readonly artifacts?: readonly string[];
}

export interface Problem {
  readonly term: string;
  readonly why: string;
  readonly fix: string;
}

export type Verdict =
  | {
      readonly ok: true;
      readonly dep: Dependency;
      /** The expression judged (an override's licence when one applies). */
      readonly licence: string;
      /** The terms the package is used under (one side of each OR). */
      readonly terms: readonly string[];
      readonly exceptions: readonly LicenceException[];
      readonly override: LicenceOverride | undefined;
    }
  | {
      readonly ok: false;
      readonly dep: Dependency;
      readonly licence: string | undefined;
      readonly problems: readonly Problem[];
    };

/** Canonical spellings of every id the policy names (`apache-2.0` → `Apache-2.0`, `llvm-exception` → …). */
function canonicalIds(policy: Policy): Map<string, string> {
  const ids = new Map<string, string>();
  for (const entry of [...policy.allow, ...policy.exceptions.map((e) => e.licence)]) {
    for (const id of entry.split(' WITH ')) ids.set(id.toLowerCase(), id);
  }
  return ids;
}

const FIX_REPLACE = 'replace it with a permissively licensed alternative (no exception can allow this licence here)';
const FIX_UNKNOWN = `read the package's licence: add an OVERRIDES entry (config/licenses.ts) with the licence and where you found it, or replace the package (${DOCS})`;

/** Why a term is not acceptable for `dep`, and what to do about it. */
function explain(term: string, dep: Dependency, policy: Policy): Problem {
  const deny = policy.deny.find((rule) => rule.pattern.test(term));
  if (deny !== undefined && (dep.scope === 'shipped' || deny.toolchain)) {
    return {
      term,
      why: dep.scope === 'shipped' ? deny.why : `${deny.why}; refused even in dev tools`,
      fix: dep.scope === 'shipped' ? FIX_REPLACE : 'remove it from the toolchain, or replace it',
    };
  }
  if (deny !== undefined) {
    return {
      term,
      why: `${deny.why} (a dev tool: allowed only by a dev-scope exception)`,
      fix: `if it never ships, add a dev-scope EXCEPTIONS entry (config/licenses.ts) with the reason; otherwise replace it`,
    };
  }
  const review = policy.review.find((rule) => rule.pattern.test(term));
  if (review !== undefined) {
    return {
      term,
      why: review.why,
      fix: `find a permissively licensed alternative, or add a reviewed EXCEPTIONS entry (config/licenses.ts) naming the package, the reason and the obligation (${DOCS})`,
    };
  }
  return {
    term,
    why: 'not on the allowlist (config/licenses.ts SHIPPED_ALLOW)',
    fix: `read the licence: if it is permissive, add it to SHIPPED_ALLOW and scripts/deny.toml; if not, replace the package (${DOCS})`,
  };
}

/**
 * Judges one package. `used` collects the exceptions and overrides that applied (unused ones are reported).
 * Prices: an allowlisted term by its PREFERRED rank, a reviewed exception or a dev REVIEW licence far above, so a
 * package offering `MIT OR MPL-2.0` is always used under MIT.
 */
export function judge(dep: Dependency, policy: Policy = POLICY, used?: Set<object>): Verdict {
  const banned = policy.banned.find((rule) => rule.ecosystem === dep.ecosystem && rule.pattern.test(dep.name));
  if (banned !== undefined) {
    return {
      ok: false,
      dep,
      licence: dep.declared,
      problems: [
        {
          term: dep.declared ?? '(none)',
          why: `${dep.name} is banned by name (config/licenses.ts BANNED): ${banned.why}`,
          fix: `remove it; use ${banned.instead} (no exception can allow a banned package)`,
        },
      ],
    };
  }
  const override = policy.overrides.find(
    (o) => o.ecosystem === dep.ecosystem && o.package === dep.name && o.version === dep.version,
  );
  if (override !== undefined) used?.add(override);
  const licence = override?.licence ?? dep.declared;
  const rule = policy.packageRules?.find((r) => r.ecosystem === dep.ecosystem && r.pattern.test(dep.name));
  if (rule !== undefined && (rule.licence === undefined || licence?.trim() !== rule.licence)) {
    return { ok: false, dep, licence, problems: [{ term: licence ?? '(none)', why: rule.why, fix: rule.fix }] };
  }
  if (licence === undefined || licence.trim() === '') {
    return { ok: false, dep, licence, problems: [{ term: '(none)', why: 'no licence declared', fix: FIX_UNKNOWN }] };
  }
  const ids = canonicalIds(policy);
  let tree;
  try {
    tree = parseSpdx(licence, (id) => ids.get(id));
  } catch (error) {
    if (!(error instanceof SpdxParseError)) throw error;
    return { ok: false, dep, licence, problems: [{ term: licence, why: error.message, fix: FIX_UNKNOWN }] };
  }
  const allow = new Set(policy.allow);
  const rank = (term: string): number => {
    const preferred = policy.preferred.indexOf(term);
    return preferred >= 0 ? preferred : policy.preferred.length + policy.allow.indexOf(term);
  };
  const exceptionFor = (term: string): LicenceException | undefined =>
    policy.exceptions.find(
      (e) => e.ecosystem === dep.ecosystem && e.package === dep.name && e.scope === dep.scope && e.licence === term,
    );
  const cost = (term: string): number | undefined => {
    const deny = policy.deny.find((rule) => rule.pattern.test(term));
    if (deny !== undefined && (dep.scope === 'shipped' || deny.toolchain)) return undefined;
    if (deny === undefined && allow.has(term)) return rank(term);
    if (exceptionFor(term) !== undefined) return 10_000;
    if (deny === undefined && dep.scope === 'dev' && policy.review.some((rule) => rule.pattern.test(term)))
      return 1_000;
    return undefined;
  };
  const choice = cheapestChoice(tree, cost);
  if (choice === null) {
    return { ok: false, dep, licence, problems: termsOf(tree).map((term) => explain(term, dep, policy)) };
  }
  const exceptions = choice.terms.flatMap((term) => {
    if (allow.has(term)) return [];
    const exception = exceptionFor(term);
    return exception === undefined ? [] : [exception];
  });
  for (const exception of exceptions) used?.add(exception);
  return { ok: true, dep, licence, terms: choice.terms, exceptions, override };
}

/** Policy entries that cannot work: exceptions for licences that need none or that nothing may except. */
export function policyErrors(policy: Policy = POLICY): string[] {
  const errors: string[] = [];
  for (const e of policy.exceptions) {
    const label = `EXCEPTIONS ${e.ecosystem} ${e.package} (${e.licence})`;
    if (policy.allow.includes(e.licence))
      errors.push(`${label}: ${e.licence} is on the allowlist; remove the exception`);
    const deny = policy.deny.find((rule) => rule.pattern.test(e.licence));
    if (deny !== undefined && (e.scope === 'shipped' || deny.toolchain)) {
      errors.push(`${label}: ${e.licence} cannot be excepted for ${e.scope} code (${deny.why})`);
    }
    if (e.scope === 'dev' && policy.review.some((rule) => rule.pattern.test(e.licence))) {
      errors.push(`${label}: dev tools may use ${e.licence} without an exception; remove it`);
    }
    if (e.reason.trim() === '' || e.obligation.trim() === '') errors.push(`${label}: needs a reason and an obligation`);
  }
  return errors;
}

/**
 * Where packages may not come from: each `files` entry (a lockfile, an .npmrc) is searched for BANNED_REGISTRIES.
 * Pure (the caller reads the files), so it is tested on text.
 */
export function registryErrors(files: readonly { readonly file: string; readonly text: string }[]): string[] {
  const errors: string[] = [];
  for (const { file, text } of files) {
    for (const registry of BANNED_REGISTRIES) {
      const line = text.split('\n').findIndex((entry) => registry.pattern.test(entry));
      if (line >= 0) {
        errors.push(
          `${file}:${String(line + 1)} names a banned registry: ${registry.why} → remove the registry and every package from it (${DOCS})`,
        );
      }
    }
  }
  return errors;
}

/** The files that say where packages come from. */
function registryFiles(root: string): { file: string; text: string }[] {
  return ['pnpm-lock.yaml', '.npmrc', 'pnpm-workspace.yaml']
    .filter((file) => existsSync(path.join(root, file)))
    .map((file) => ({ file, text: readFileSync(path.join(root, file), 'utf8') }));
}

// ── npm ─────────────────────────────────────────────────────────────────────────────────────────────

export interface InstalledPackage {
  readonly name: string;
  readonly version: string;
  /** The package directory (real path). */
  readonly dir: string;
  readonly manifest: Readonly<Record<string, unknown>>;
}

const keyOf = (name: string, version: string): string => `${name}@${version}`;

function readManifest(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as Record<string, unknown>;
}

/** Every package pnpm installed: the real directories under node_modules/.pnpm/<entry>/node_modules. */
export function installedPackages(root: string = REPO_ROOT): Map<string, InstalledPackage> {
  const store = path.join(root, 'node_modules', '.pnpm');
  if (!existsSync(store)) throw new Error('node_modules/.pnpm not found: run pnpm install');
  const found = new Map<string, InstalledPackage>();
  const add = (dir: string): void => {
    if (!existsSync(path.join(dir, 'package.json'))) return;
    const manifest = readManifest(dir);
    const { name, version } = manifest;
    if (typeof name !== 'string' || typeof version !== 'string') return;
    const key = keyOf(name, version);
    if (!found.has(key)) found.set(key, { name, version, dir, manifest });
  };
  const realDirs = (dir: string): string[] =>
    readdirSync(dir)
      .map((entry) => path.join(dir, entry))
      .filter((full) => {
        const stat = lstatSync(full);
        return stat.isDirectory() && !stat.isSymbolicLink();
      });
  for (const entry of readdirSync(store).sort()) {
    const modules = path.join(store, entry, 'node_modules');
    if (entry === 'node_modules' || !existsSync(modules)) continue;
    for (const dir of realDirs(modules)) {
      if (path.basename(dir).startsWith('@')) realDirs(dir).forEach(add);
      else add(dir);
    }
  }
  return found;
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/**
 * The keys (`name@version`) of everything an artifact's package `dependencies` reach: dependencies, optional
 * dependencies and peers, each resolved as Node does from the package's real directory (its own node_modules, then
 * pnpm's siblings).
 */
export function artifactKeys(artifact: NoticesArtifact, root: string = REPO_ROOT): Set<string> {
  const keys = new Set<string>();
  const seen = new Set<string>();
  const visit = (linked: string, from: string): void => {
    const dir = realpathSync(linked);
    if (seen.has(dir)) return;
    seen.add(dir);
    const manifest = readManifest(dir);
    const name = String(manifest['name']);
    // A workspace package (@cuckcode/ui, linked from packages/): first-party, under the repo's own licence, so it is
    // no inventory entry; what IT depends on is still followed.
    if (dir.split(path.sep).includes('node_modules')) keys.add(keyOf(name, String(manifest['version'])));
    const siblings = path.resolve(dir, ...name.split('/').map(() => '..'));
    const optional = new Set([
      ...Object.keys(record(manifest['optionalDependencies'])),
      ...Object.keys(record(manifest['peerDependencies'])),
      // An optional peer may be declared in peerDependenciesMeta alone (debug → supports-color); pnpm links it.
      ...Object.keys(record(manifest['peerDependenciesMeta'])),
    ]);
    for (const dep of new Set([...Object.keys(record(manifest['dependencies'])), ...optional])) {
      const target = [path.join(dir, 'node_modules', dep), path.join(siblings, dep)].find((p) => existsSync(p));
      if (target !== undefined) visit(target, name);
      else if (!optional.has(dep))
        throw new Error(`${name} (from ${from}) needs ${dep}, which is not installed: run pnpm install`);
    }
  };
  const dir = path.join(root, artifact.packageDir);
  const from = toPosix(path.relative(root, path.join(dir, 'package.json')));
  if (!existsSync(path.join(dir, 'package.json'))) {
    throw new Error(
      `${from} not found, so the ${artifact.id} artifact ships nothing: remove its entry from NOTICES_ARTIFACTS (scripts/lib/notices.ts), or restore the package`,
    );
  }
  const manifest = readManifest(dir);
  for (const dep of Object.keys(record(manifest['dependencies']))) visit(path.join(dir, 'node_modules', dep), from);
  return keys;
}

/** Each artifact's shipped keys, by artifact id. */
export function keysByArtifact(
  root: string = REPO_ROOT,
  artifacts: readonly NoticesArtifact[] = NOTICES_ARTIFACTS,
): Map<string, Set<string>> {
  return new Map(artifacts.map((artifact) => [artifact.id, artifactKeys(artifact, root)]));
}

/** The keys any artifact ships. */
export function shippedKeys(
  root: string = REPO_ROOT,
  artifacts: readonly NoticesArtifact[] = NOTICES_ARTIFACTS,
): Set<string> {
  return new Set([...keysByArtifact(root, artifacts).values()].flatMap((keys) => [...keys]));
}

/** package.json `license` (or the legacy `license.type` / `licenses[].type`), as an SPDX expression. */
export function declaredLicence(manifest: Readonly<Record<string, unknown>>): string | undefined {
  const { license, licenses } = manifest;
  if (typeof license === 'string') return license;
  const type = record(license)['type'];
  if (typeof type === 'string') return type;
  if (Array.isArray(licenses)) {
    const types = licenses.map((l) => record(l)['type']).filter((t): t is string => typeof t === 'string');
    if (types.length === 1) return types[0];
    if (types.length > 1) return types.map((t) => `(${t})`).join(' OR ');
  }
  return undefined;
}

export type InventoryPackage = InstalledPackage & {
  readonly scope: Scope;
  /** The ids of the artifacts that ship it (empty for a dev package). */
  readonly artifacts: readonly string[];
};

export interface NpmInventory {
  readonly packages: readonly InventoryPackage[];
}

export function npmInventory(
  root: string = REPO_ROOT,
  artifacts: readonly NoticesArtifact[] = NOTICES_ARTIFACTS,
): NpmInventory {
  const installed = installedPackages(root);
  const byArtifact = keysByArtifact(root, artifacts);
  for (const keys of byArtifact.values()) {
    for (const key of keys) {
      if (!installed.has(key))
        throw new Error(`${key} is a dependency but not under node_modules/.pnpm: run pnpm install`);
    }
  }
  const packages = [...installed.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, pkg]): InventoryPackage => {
      const shippedBy = [...byArtifact].filter(([, keys]) => keys.has(key)).map(([id]) => id);
      return { ...pkg, scope: shippedBy.length > 0 ? 'shipped' : 'dev', artifacts: shippedBy };
    });
  return { packages };
}

// ── Licence files ───────────────────────────────────────────────────────────────────────────────────

/** Licence, copyright and NOTICE files at a package's top level (`LICENSE`, `LICENSE-MIT`, `COPYING.md`, …). */
const LICENCE_FILE = /^(?:LICEN[CS]E|COPYING|COPYRIGHT|NOTICE|UNLICENSE)(?:[-._][\w.-]*)?$/i;
const CODE_FILE = /\.(?:[cm]?js|ts|json|rs|html?|css|toml|ya?ml)$/i;

/** The licence a file is named for (`LICENSE-APACHE` → Apache), or undefined for `LICENSE`, `NOTICE`, … */
const FILE_LICENCES: readonly (readonly [RegExp, string])[] = [
  [/0BSD/i, '0BSD'],
  [/APACHE/i, 'Apache-2.0'],
  [/MIT/i, 'MIT'],
  [/ZLIB/i, 'Zlib'],
  [/BSD/i, 'BSD-'],
  [/ISC/i, 'ISC'],
  [/MPL/i, 'MPL-'],
  [/LGPL/i, 'LGPL-'],
  [/GPL/i, 'GPL-'],
  [/CC0/i, 'CC0-'],
  [/BOOST|BSL/i, 'BSL-'],
  [/UNICODE/i, 'Unicode-'],
];

export function fileLicence(fileName: string): string | undefined {
  if (/^UNLICENSE/i.test(fileName)) return 'Unlicense';
  if (/^NOTICE/i.test(fileName)) return undefined;
  const suffix = fileName.replace(/^(?:LICEN[CS]E|COPYING|COPYRIGHT)/i, '').replace(/\.(?:md|txt|markdown|rst)$/i, '');
  return FILE_LICENCES.find(([pattern]) => pattern.test(suffix))?.[1];
}

/** Line endings, BOM and trailing spaces normalised, so the same text from two packages is printed once. */
export function normalizeText(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

export interface LicenceFile {
  readonly name: string;
  readonly text: string;
}

/** The licence files in `dir` (plus `extra`, a manifest's `license-file`), sorted by name. */
export function licenceFiles(dir: string, extra?: string): LicenceFile[] {
  const names = readdirSync(dir).filter(
    (name) => LICENCE_FILE.test(name) && !CODE_FILE.test(name) && statSync(path.join(dir, name)).isFile(),
  );
  if (extra !== undefined && !names.includes(extra) && existsSync(path.join(dir, extra))) names.push(extra);
  return names.sort().map((name) => ({ name, text: normalizeText(readFileSync(path.join(dir, name), 'utf8')) }));
}

/** Only the files for the licence used: `LICENSE-APACHE` goes when a package is used under MIT; unnamed files stay. */
export function filesForTerms(files: readonly LicenceFile[], terms: readonly string[]): LicenceFile[] {
  return files.filter((file) => {
    const licence = fileLicence(file.name);
    return licence === undefined || terms.some((term) => term.startsWith(licence));
  });
}

// ── Crates ──────────────────────────────────────────────────────────────────────────────────────────

export interface CrateRecord {
  readonly name: string;
  readonly version: string;
  readonly license: string | null;
  readonly authors: readonly string[];
  /** Linked into the shipped binaries: a normal (not dev, not build) dependency, not behind a proc-macro or `e2e`. */
  readonly ships: boolean;
  /** Its licence files for the licence used, by text id (shipped crates only). */
  readonly files: readonly { readonly name: string; readonly text: string }[];
}

export interface CrateSnapshot {
  readonly generated: string;
  readonly crates: readonly CrateRecord[];
  readonly texts: Readonly<Record<string, string>>;
}

interface CargoPackage {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly source: string | null;
  readonly license: string | null;
  readonly license_file: string | null;
  readonly authors: readonly string[];
  readonly manifest_path: string;
  readonly targets: readonly { readonly kind: readonly string[] }[];
}
interface CargoMetadata {
  readonly packages: readonly CargoPackage[];
  readonly resolve: {
    readonly root: string;
    readonly nodes: readonly {
      readonly id: string;
      readonly deps: readonly {
        readonly pkg: string;
        readonly dep_kinds: readonly { readonly kind: string | null }[];
      }[];
    }[];
  };
}

function cargoMetadata(root: string, allFeatures: boolean): CargoMetadata {
  const args = ['metadata', '--format-version', '1', '--locked', '--manifest-path', CARGO_MANIFEST];
  if (allFeatures) args.push('--all-features');
  const out = execFileSync('cargo', args, {
    cwd: root,
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return JSON.parse(out.toString()) as CargoMetadata;
}

/** Ids of the packages the default build links: normal edges from the root, stopping at proc-macros. */
export function linkedPackageIds(metadata: CargoMetadata): Set<string> {
  const byId = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const linked = new Set<string>();
  const visit = (id: string): void => {
    if (linked.has(id)) return;
    if (byId.get(id)?.targets.some((t) => t.kind.includes('proc-macro')) === true) return;
    linked.add(id);
    for (const dep of nodes.get(id)?.deps ?? []) {
      if (dep.dep_kinds.some((k) => k.kind === null)) visit(dep.pkg);
    }
  };
  visit(metadata.resolve.root);
  return linked;
}

const textId = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** A fresh snapshot of the crates from cargo (downloads crates it has not fetched yet; Cargo.lock is not changed). */
export function snapshotFromCargo(root: string = REPO_ROOT, policy: Policy = POLICY): CrateSnapshot {
  const all = cargoMetadata(root, true);
  const linked = linkedPackageIds(cargoMetadata(root, false));
  const texts: Record<string, string> = {};
  const crates = all.packages
    .filter((p) => p.source?.includes('crates.io') === true)
    .map((p): CrateRecord => {
      const ships = linked.has(p.id);
      const dep: Dependency = {
        ecosystem: 'crate',
        name: p.name,
        version: p.version,
        scope: 'shipped',
        declared: p.license ?? undefined,
      };
      const verdict = judge(dep, policy);
      let files: CrateRecord['files'] = [];
      if (ships) {
        const found = licenceFiles(path.dirname(p.manifest_path), p.license_file ?? undefined);
        files = (verdict.ok ? filesForTerms(found, verdict.terms) : found).map((file) => {
          const id = textId(file.text);
          texts[id] = file.text;
          return { name: file.name, text: id };
        });
      }
      return { name: p.name, version: p.version, license: p.license, authors: [...p.authors], ships, files };
    })
    .sort((a, b) => (a.name === b.name ? compareVersions(a.version, b.version) : a.name < b.name ? -1 : 1));
  const sortedTexts = Object.fromEntries(Object.entries(texts).sort(([a], [b]) => (a < b ? -1 : 1)));
  return {
    generated: `by pnpm licenses:gen from ${DEFAULT_LOCK} (cargo metadata); never edit by hand`,
    crates,
    texts: sortedTexts,
  };
}

function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

export function readSnapshot(root: string = REPO_ROOT): CrateSnapshot | undefined {
  const file = path.join(root, CRATES_FILE);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as CrateSnapshot) : undefined;
}

/** Crates in Cargo.lock but not in the snapshot, and the other way round (`name@version`). */
export function snapshotDrift(
  snapshot: CrateSnapshot | undefined,
  root: string = REPO_ROOT,
): { missing: string[]; extra: string[] } {
  const lockFile = path.join(root, DEFAULT_LOCK);
  const locked = existsSync(lockFile)
    ? parseCargoLock(readFileSync(lockFile, 'utf8')).map((c) => keyOf(c.name, c.version))
    : [];
  const snap = new Set((snapshot?.crates ?? []).map((c) => keyOf(c.name, c.version)));
  const lock = new Set(locked);
  return { missing: [...lock].filter((k) => !snap.has(k)).sort(), extra: [...snap].filter((k) => !lock.has(k)).sort() };
}

// ── Notices ─────────────────────────────────────────────────────────────────────────────────────────

export interface NoticeEntry {
  /** `name version`. */
  readonly label: string;
  /** The expression, and the licence used when it offers a choice. */
  readonly licence: string;
  readonly body: string;
}

const RULE = '='.repeat(80);
const THIN = '-'.repeat(80);

function canonicalText(term: string, root: string): string {
  const id = term.split(' WITH ')[0] ?? term;
  const file = path.join(root, TEXTS_DIR, `${id}.txt`);
  if (!existsSync(file)) {
    throw new Error(
      `no licence file in a package used under ${term}, and no ${TEXTS_DIR}/${id}.txt: add the canonical text`,
    );
  }
  return normalizeText(readFileSync(file, 'utf8'));
}

/** The body for a package without any licence file: its holders, then the canonical text of each licence used. */
function fallbackBody(terms: readonly string[], holders: string, root: string): string {
  const texts = terms.map((term) => canonicalText(term, root));
  // A canonical text that carries its own copyright line (Unicode's) needs no second one.
  const own = texts.some((text) => /^Copyright /m.test(text));
  return [...(own ? [] : [`Copyright (c) ${holders}`]), ...texts].join('\n\n');
}

function licenceLabel(verdict: Verdict & { ok: true }): string {
  const chosen = verdict.terms.join(' AND ');
  const bare = (text: string): string => text.replace(/[()]/g, '').trim();
  return bare(chosen) === bare(verdict.licence) ? verdict.licence : `${verdict.licence} (used under ${chosen})`;
}

const stripEmail = (author: string): string =>
  author
    .replace(/\s*<[^>]*>/g, '')
    .replace(/\s*\([^)]*\)/g, '')
    .trim();

function npmHolders(pkg: InstalledPackage): string {
  const { author } = pkg.manifest;
  const name = typeof author === 'string' ? stripEmail(author) : record(author)['name'];
  return typeof name === 'string' && name !== '' ? name : `the ${pkg.name} authors`;
}

/** Groups entries by identical body; groups ordered by their first label. */
function renderGroups(entries: readonly NoticeEntry[]): string {
  const groups = new Map<string, NoticeEntry[]>();
  for (const entry of entries) groups.set(entry.body, [...(groups.get(entry.body) ?? []), entry]);
  const sorted = [...groups.entries()]
    .map(([body, list]) => ({ body, list: [...list].sort((a, b) => (a.label < b.label ? -1 : 1)) }))
    .sort((a, b) => ((a.list[0]?.label ?? '') < (b.list[0]?.label ?? '') ? -1 : 1));
  return sorted
    .map(({ body, list }) => [THIN, ...list.map((e) => `${e.label} - ${e.licence}`), THIN, '', body].join('\n'))
    .join('\n\n\n');
}

export interface NoticeInputs {
  readonly npm: readonly { readonly pkg: InventoryPackage; readonly verdict: Verdict & { ok: true } }[];
  readonly crates: readonly { readonly crate: CrateRecord; readonly verdict: Verdict & { ok: true } }[];
  readonly texts: Readonly<Record<string, string>>;
  readonly assets: readonly { readonly asset: BundledAsset; readonly verdict: Verdict & { ok: true } }[];
}

/** One artifact's notices: the npm packages it ships, and for the app the crates and the assets. */
export function renderNotices(
  inputs: NoticeInputs,
  root: string = REPO_ROOT,
  artifact: NoticesArtifact = APP_NOTICES,
): string {
  const shipped = inputs.npm.filter(({ pkg }) => pkg.artifacts.includes(artifact.id));
  const npm = shipped.map(({ pkg, verdict }): NoticeEntry => {
    const files = filesForTerms(licenceFiles(pkg.dir), verdict.terms);
    const body =
      files.length > 0 ? files.map((f) => f.text).join('\n\n') : fallbackBody(verdict.terms, npmHolders(pkg), root);
    return { label: `${pkg.name} ${pkg.version}`, licence: licenceLabel(verdict), body };
  });
  const crates = (artifact.native ? inputs.crates : []).map(({ crate, verdict }): NoticeEntry => {
    const texts = crate.files.map((f) => {
      const text = inputs.texts[f.text];
      if (text === undefined)
        throw new Error(`${CRATES_FILE}: text ${f.text} of ${crate.name} is missing; run pnpm licenses:gen --crates`);
      return text;
    });
    const holders =
      crate.authors
        .map(stripEmail)
        .filter((a) => a !== '')
        .join(', ') || `the ${crate.name} authors`;
    const body = texts.length > 0 ? texts.join('\n\n') : fallbackBody(verdict.terms, holders, root);
    return { label: `${crate.name} ${crate.version}`, licence: licenceLabel(verdict), body };
  });
  const assets = (artifact.native ? inputs.assets : []).map(({ asset, verdict }): NoticeEntry => {
    const lines = [`Used for: ${asset.usedFor}`, `Source: ${asset.source}`];
    return {
      label: asset.version === '' ? asset.name : `${asset.name} ${asset.version}`,
      licence: licenceLabel(verdict),
      body: [...lines, '', fallbackBody(verdict.terms, asset.holders, root)].join('\n'),
    };
  });
  const part = (title: string, entries: readonly NoticeEntry[]): string =>
    [RULE, `${title} (${String(entries.length)})`, RULE, '', renderGroups(entries), ''].join('\n');
  const parts = [part(`PART 1. ${artifact.npmPart}`, npm)];
  if (artifact.native) {
    parts.push(part('PART 2. Desktop application: Rust crates', crates));
    parts.push(part('PART 3. Other components and data', assets));
  }
  return [
    'THIRD-PARTY SOFTWARE NOTICES',
    RULE,
    '',
    `${artifact.subject} includes the open-source software listed below. Each entry names the`,
    'component, its version and the licence it is used under (when a component offers a choice of',
    'licences, the one used is named), followed by the licence and copyright notices that came with',
    'it. Identical notices are printed once, under every component that shares them.',
    '',
    'Generated from the lockfiles by `pnpm licenses:gen`; do not edit by hand.',
    '',
    parts.join('\n\n'),
  ].join('\n');
}

// ── The run ─────────────────────────────────────────────────────────────────────────────────────────

export interface Evaluation {
  readonly verdicts: readonly Verdict[];
  readonly errors: readonly string[];
  readonly notices: NoticeInputs;
}

/** Judges npm, crates and assets; collects drift, unused entries and policy errors. */
export function evaluate(
  npm: NpmInventory,
  snapshot: CrateSnapshot | undefined,
  root: string = REPO_ROOT,
  policy: Policy = POLICY,
  assets: readonly BundledAsset[] = ASSETS,
): Evaluation {
  const used = new Set<object>();
  const errors = [...policyErrors(policy), ...registryErrors(registryFiles(root))];
  const verdicts: Verdict[] = [];
  const notices: {
    npm: NoticeInputs['npm'][number][];
    crates: NoticeInputs['crates'][number][];
    assets: NoticeInputs['assets'][number][];
  } = { npm: [], crates: [], assets: [] };

  for (const pkg of npm.packages) {
    const dep: Dependency = {
      ecosystem: 'npm',
      name: pkg.name,
      version: pkg.version,
      scope: pkg.scope,
      declared: declaredLicence(pkg.manifest),
      artifacts: pkg.artifacts,
    };
    const verdict = judge(dep, policy, used);
    verdicts.push(verdict);
    if (verdict.ok && pkg.scope === 'shipped') notices.npm.push({ pkg, verdict });
  }

  const drift = snapshotDrift(snapshot, root);
  if (drift.missing.length > 0 || drift.extra.length > 0) {
    const list = (keys: string[]): string =>
      keys.slice(0, 8).join(', ') + (keys.length > 8 ? `, … (${String(keys.length)})` : '');
    errors.push(
      `${CRATES_FILE} does not match ${DEFAULT_LOCK}` +
        (drift.missing.length > 0 ? `; not in the snapshot: ${list(drift.missing)}` : '') +
        (drift.extra.length > 0 ? `; no longer locked: ${list(drift.extra)}` : '') +
        ' → run pnpm licenses:gen (it needs cargo), then commit both files',
    );
  }
  for (const crate of snapshot?.crates ?? []) {
    const dep: Dependency = {
      ecosystem: 'crate',
      name: crate.name,
      version: crate.version,
      scope: 'shipped',
      declared: crate.license ?? undefined,
    };
    const verdict = judge(dep, policy, used);
    verdicts.push(verdict);
    if (verdict.ok && crate.ships) notices.crates.push({ crate, verdict });
  }

  for (const asset of assets) {
    const dep: Dependency = {
      ecosystem: 'asset',
      name: asset.name,
      version: asset.version,
      scope: 'shipped',
      declared: asset.licence,
    };
    const verdict = judge(dep, policy, used);
    verdicts.push(verdict);
    if (verdict.ok) notices.assets.push({ asset, verdict });
  }

  for (const e of policy.exceptions) {
    if (!used.has(e))
      errors.push(`EXCEPTIONS ${e.ecosystem} ${e.package} (${e.licence}, ${e.scope}) matched nothing: remove it`);
  }
  for (const o of policy.overrides) {
    if (!used.has(o))
      errors.push(`OVERRIDES ${o.ecosystem} ${o.package}@${o.version} matched nothing: remove or update it`);
  }
  return { verdicts, errors, notices: { ...notices, texts: snapshot?.texts ?? {} } };
}

export function formatProblems(evaluation: Evaluation): string[] {
  const lines: string[] = [];
  for (const verdict of evaluation.verdicts) {
    if (verdict.ok) continue;
    const { dep } = verdict;
    lines.push(`  ✗ ${dep.name}@${dep.version} (${dep.ecosystem}, ${dep.scope})`);
    lines.push(`      licence: ${verdict.licence ?? '(none declared)'}`);
    for (const problem of verdict.problems) {
      lines.push(`      why:     ${problem.term === verdict.licence ? '' : `${problem.term}: `}${problem.why}`);
      lines.push(`      do:      ${problem.fix}`);
    }
  }
  for (const error of evaluation.errors) lines.push(`  ✗ ${error}`);
  return lines;
}

/** Packages per licence expression, shipped and dev, per ecosystem (the inventory in docs/licensing.md). */
export function report(evaluation: Evaluation): string {
  const linked = new Set(evaluation.notices.crates.map(({ crate }) => keyOf(crate.name, crate.version)));
  const groupOf = ({ ecosystem, name, version, scope, artifacts }: Dependency): string => {
    if (ecosystem === 'npm' && scope === 'shipped') return `npm shipped (${(artifacts ?? []).join(', ')})`;
    if (ecosystem !== 'crate') return `${ecosystem} ${scope}`;
    return linked.has(keyOf(name, version)) ? 'crate shipped (linked)' : 'crate build/dev/e2e only (judged as shipped)';
  };
  const counts = new Map<string, Map<string, number>>();
  for (const verdict of evaluation.verdicts) {
    const group = groupOf(verdict.dep);
    const licence = verdict.ok ? licenceLabel(verdict) : `${verdict.licence ?? '(none)'} [FAILS]`;
    const table = counts.get(group) ?? new Map<string, number>();
    table.set(licence, (table.get(licence) ?? 0) + 1);
    counts.set(group, table);
  }
  const out: string[] = [];
  for (const [group, table] of [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const total = [...table.values()].reduce((a, b) => a + b, 0);
    out.push(`${group} (${String(total)})`);
    for (const [licence, count] of [...table.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
      out.push(`  ${String(count).padStart(4)}  ${licence}`);
    }
  }
  return out.join('\n');
}

function cargoAvailable(): boolean {
  try {
    execFileSync('cargo', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: { check: { type: 'boolean' }, crates: { type: 'boolean' }, report: { type: 'boolean' } },
  });
  const log = (line: string): void => {
    process.stdout.write(`${line}\n`);
  };
  const npm = npmInventory();
  let snapshot = readSnapshot();
  const write = values.check !== true && values.report !== true;

  if (write) {
    const drift = snapshotDrift(snapshot);
    const stale = snapshot === undefined || drift.missing.length > 0 || drift.extra.length > 0;
    if (values.crates === true || stale) {
      if (!cargoAvailable()) {
        log(
          `licenses: ${CRATES_FILE} needs a refresh from ${DEFAULT_LOCK}, and cargo is not on PATH (install the pinned toolchain, rust-toolchain.toml)`,
        );
        return 1;
      }
      log(`licenses: reading the crates with cargo metadata (${DEFAULT_LOCK}) …`);
      snapshot = snapshotFromCargo();
    }
  }

  const evaluation = evaluate(npm, snapshot);
  if (values.report === true) {
    log(report(evaluation));
    return 0;
  }
  const problems = formatProblems(evaluation);
  if (problems.length > 0) {
    log(
      `check:licenses: ${String(problems.filter((l) => l.startsWith('  ✗')).length)} problem(s) — the policy is config/licenses.ts, the why in ${DOCS}\n`,
    );
    problems.forEach(log);
    if (write) log('\nnothing written');
    return 1;
  }

  const files = NOTICES_ARTIFACTS.map((artifact) => {
    const full = path.join(REPO_ROOT, artifact.file);
    return {
      file: artifact.file,
      full,
      notices: renderNotices(evaluation.notices, REPO_ROOT, artifact),
      current: existsSync(full) ? readFileSync(full, 'utf8') : '',
    };
  });
  if (values.check === true) {
    const stale = files.filter(({ notices, current }) => notices !== current);
    for (const { file } of stale) {
      log(
        `check:licenses: ${file} is out of date (a dependency or its licence files changed) → run pnpm licenses:gen and commit it`,
      );
    }
    if (stale.length > 0) return 1;
    const shipped = evaluation.verdicts.filter((v) => v.dep.scope === 'shipped').length;
    const names = files.map(({ file }) => file).join(', ');
    log(
      `check:licenses: ${String(evaluation.verdicts.length)} packages ok (${String(shipped)} shipped), ${names} current`,
    );
    return 0;
  }
  if (snapshot !== undefined) {
    const text = await formatForRepo(CRATES_FILE, JSON.stringify(snapshot));
    writeFileSync(path.join(REPO_ROOT, CRATES_FILE), text);
    log(`wrote ${CRATES_FILE} (${String(snapshot.crates.length)} crates)`);
  }
  for (const { file, full, notices, current } of files) {
    writeFileSync(full, notices);
    log(`wrote ${file} (${String(Buffer.byteLength(notices))} bytes)${current === notices ? ', unchanged' : ''}`);
  }
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
