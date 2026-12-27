/**
 * check-private-infra (`pnpm check:private-infra`, part of `pnpm check:static`) — fails when shipped code or docs name
 * private infrastructure: a LAN address, a tailnet host, a home or NAS path, an email address on a real domain, an
 * SSH public key (an authorized key names a machine), or one of the owner's own machine names, hosts and paths.
 * check:secrets finds secrets; this finds what tells a stranger where things run.
 *
 * Two kinds of rule:
 *   - GENERIC rules, here, for everyone: they need no list of anybody's machines.
 *   - OWNER TERMS, read from TERMS_FILE when it exists: the owner's machine names, hostnames and paths. That file
 *     never ships (it is on NEVER_SHIP), so the public tree names none of them, not even in this checker.
 *
 * There is no per-finding allowlist. The only files left out are NEVER_SHIP: the ones the public release snapshot
 * (scripts/private-infra-snapshot.ts, docs/release.md) leaves out. Anything else that ships must be clean, so a
 * finding is fixed in the file: a neutral name in mock data in prose, an env variable or the
 * owner's rig file (scripts/private-infra-rigs.ts) for a default.
 *
 * Findings name the file, the line and the kind, never the matched text.
 *
 * Usage: node scripts/private-infra.ts [--root <dir>] [--terms <file>]
 */
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT, toPosix } from './lib/paths.ts';

/** The owner's own terms (machine names, hosts, paths). Never ships. */
export const TERMS_FILE = 'scripts/private-infra.local.json';

/**
 * What the public release snapshot leaves out: the build ledger, the private design records, the owner's own
 * terms and rig names, the owner's CI evidence record, the owner's notes, the screenshots the browser tests compare
 * with (38 MB; `playwright test --update-snapshots` makes them again), two recorded sessions of the owner's with
 * what reads them, the tests and the check that read the private design records or the ledger, and the benchmark tasks cut from the owner's other projects. A path ending in `/` is a folder; `**` is any folders and `*` any part of a name. docs/release.md lists
 * the same entries (a test holds them equal). Everything else ships, and the scan holds it clean.
 */
export const NEVER_SHIP: readonly string[] = [
  'LEDGER.md',
  'docs/design/',
  'docs/w0/',
  TERMS_FILE,
  'scripts/flaky-quarantine.json',
  'notes/',
  'Todo.md',
  'docs/backlog.md',
  'tests/e2e/**/*.png',
  'tests/unit/agent-runtime/fixtures/reviewer-session.ts',
  'tests/unit/agent-runtime/reviewer-context.test.ts',
  'tests/unit/agent-runtime/fixtures/long-research-research.json',
  'tests/unit/agent-runtime/loop-churn.test.ts',
  'scripts/check-parity.ts',
  'scripts/check-parity.test.ts',
  'tests/node/workflows/build-program.test.ts',
  'tests/unit/progress/progress.test.ts',
  'scripts/verify/reviewer-session-eval.ts',
  'scripts/verify/decision-reviewer-eval.ts',
  'server/features/evaluations/benchmark/corpus/autohub/',
  'server/features/evaluations/benchmark/corpus/sampleshop/',
  'server/features/evaluations/benchmark/verify-bench-repo.test.ts',
  'server/features/knowledge-bases/eval/gold/',
  'server/features/knowledge-bases/eval/eval.test.ts',
];

/**
 * A NEVER_SHIP file the public tree still needs in some form: the snapshot writes this instead of the original.
 * The flaky-test quarantine's entries are the owner's runs on the owner's machines (run ids, hosts, logs); the public
 * tree starts with its rules and no entries.
 */
export const SNAPSHOT_REPLACEMENTS: Readonly<Record<string, (original: string) => string>> = {
  'scripts/flaky-quarantine.json': (original) => {
    const parsed = JSON.parse(original) as { $comment?: unknown };
    const comment = typeof parsed.$comment === 'string' ? parsed.$comment : undefined;
    return `${JSON.stringify(comment === undefined ? { entries: [] } : { $comment: comment, entries: [] }, null, 2)}\n`;
  },
};

const NEVER_SHIP_GLOBS = NEVER_SHIP.filter((entry) => entry.includes('*')).map(
  (entry) =>
    new RegExp(
      `^${entry
        .split('**/')
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*'))
        .join('(?:.*/)?')}$`,
    ),
);

export const isNeverShip = (posix: string): boolean =>
  NEVER_SHIP.some((entry) => (entry.endsWith('/') ? posix.startsWith(entry) : posix === entry)) ||
  NEVER_SHIP_GLOBS.some((glob) => glob.test(posix));

export type InfraKind =
  'lan-ip' | 'tailnet-host' | 'home-path' | 'email' | 'ssh-public-key' | 'machine' | 'hostname' | 'path' | 'project';

export interface InfraFinding {
  readonly file: string;
  /** 1-based; 0 for the file's path itself. */
  readonly line: number;
  readonly kind: InfraKind;
  readonly rule: string;
}

interface Rule {
  readonly id: string;
  readonly kind: InfraKind;
  readonly pattern: RegExp;
  /** A match the rule keeps out (an example domain, a placeholder user). */
  readonly ignore?: (match: RegExpExecArray) => boolean;
  /** Files the rule does not read (third-party text). */
  readonly skipFile?: (posix: string) => boolean;
}

// ── generic rules ──

/**
 * Domains and suffixes reserved for examples and tests (RFC 2606, RFC 6761), plus the example domains the Spanish and
 * Portuguese catalogs use the way English uses example.com, and `something.tld`, the placeholder in prose.
 */
const RESERVED_DOMAINS = ['example.com', 'example.org', 'example.net', 'ejemplo.com', 'exemplo.com', 'something.tld'];
const RESERVED_SUFFIXES = ['.example', '.test', '.invalid', '.localhost', '.local'];
export function isReservedDomain(domain: string): boolean {
  const lower = domain.toLowerCase();
  if (lower === 'localhost') return true;
  if (RESERVED_DOMAINS.some((reserved) => lower === reserved || lower.endsWith(`.${reserved}`))) return true;
  return RESERVED_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/** Home-folder names that stand for "some user", not a person. */
const PLACEHOLDER_USERS = new Set([
  'user',
  'username',
  'you',
  'me',
  'name',
  'runner',
  'node',
  'app',
  'ubuntu',
  'debian',
  'builder',
  'ci',
  'dev',
  'alice',
  'bob',
  'ada',
  'someone',
  'example',
  'jane',
  'john',
  'test',
  'tester',
  'pwuser',
  'ops',
  'smoke',
  'robin',
  'riley',
  'fake',
  'alex',
  'person',
  'sam',
  'studio',
  'yo',
  'eu',
]);

/** A test, a fixture or a snapshot: made-up addresses at made-up domains are its data (owner domains are terms). */
const TEST_FILE = (posix: string): boolean =>
  /(^|\/)(tests?|__snapshots__|fixtures?)\//.test(posix) || /\.(test|spec)\.[cm]?[jt]sx?(\.snap)?$/.test(posix);

/** `icon@2x.png` is a file name, not an address. */
const FILE_EXTENSION_TLD = /\.(png|jpe?g|gif|svg|webp|avif|ico|icns|ts|tsx|js|mjs|json|md|css|html?)$/i;

/** Third-party text that must ship verbatim: licence notices and lockfiles name their authors' addresses. */
const THIRD_PARTY = (posix: string): boolean =>
  /(^|\/)THIRD-PARTY-NOTICES[^/]*$/.test(posix) ||
  posix.startsWith('licenses/') ||
  /(^|\/)(pnpm-lock\.yaml|Cargo\.lock)$/.test(posix);

export const GENERIC_RULES: readonly Rule[] = [
  { id: 'lan-ip', kind: 'lan-ip', pattern: /\b192\\*\.168\\*\.\d{1,3}\\*\.\d{1,3}\b/g },
  { id: 'tailnet-host', kind: 'tailnet-host', pattern: /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net\b/gi },
  {
    id: 'home-path',
    kind: 'home-path',
    pattern: /(?:^|[\s"'`(=:])(?:\/home|\/Users)\/([A-Za-z][A-Za-z0-9._-]{0,31})(?=\/|\b)/g,
    ignore: (match) => {
      const user = (match[1] ?? '').toLowerCase();
      // One letter names nobody (`/home/p`, `/home/x` in a test's paths).
      return user.length === 1 || PLACEHOLDER_USERS.has(user) || user.startsWith('$') || user === 'linuxbrew';
    },
  },
  {
    id: 'email',
    kind: 'email',
    pattern: /\b([A-Za-z0-9._%+-]+)@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})\b/g,
    ignore: (match) => {
      const local = match[1] ?? '';
      const domain = match[2] ?? '';
      // `git@host:repo` is an SSH URL; `user@1000.service` a systemd unit; a version `pkg@1.2.3` never matches.
      if (local === 'git' || /^\d+\./.test(domain) || FILE_EXTENSION_TLD.test(domain)) return true;
      return isReservedDomain(domain);
    },
    skipFile: (posix) => THIRD_PARTY(posix) || TEST_FILE(posix),
  },
  {
    id: 'ssh-public-key',
    kind: 'ssh-public-key',
    pattern:
      /\b(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com) AAAA[0-9A-Za-z+/]{40,}/g,
    // A made-up key in a mock or a test: its 32 key bytes are one byte repeated.
    ignore: (match) => new Set(Buffer.from(match[0].split(' ')[1] ?? '', 'base64').subarray(-32)).size === 1,
  },
];

// ── the owner's terms ──

export interface OwnerTerm {
  readonly term: string;
  readonly kind: Extract<InfraKind, 'machine' | 'hostname' | 'path' | 'project' | 'lan-ip'>;
  /** Default false: `build pc` matches `Build PC`. */
  readonly caseSensitive?: boolean;
  /** Default true: whole words only (`box` never matches `Boxer`, `vm1` never `vm12`). */
  readonly word?: boolean;
  /**
   * The made-up name the public snapshot writes in its place (`neutralise`), everywhere alike, so a test that names
   * it twice still agrees with itself. Absent: the term must not be in a shipped file at all.
   */
  readonly public?: string;
}

export interface TermsFile {
  readonly terms: readonly OwnerTerm[];
  /** Rig names the owner's build scripts read (scripts/private-infra-rigs.ts); every value is also a term. */
  readonly rigs?: Readonly<Record<string, string>>;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORD_CHAR = '[A-Za-z0-9_]';

export function ownerRules(terms: readonly OwnerTerm[]): Rule[] {
  return terms.map((term, index) => {
    const body = escapeRegExp(term.term).replace(/ +/g, '\\s+');
    const word = term.word ?? true;
    // A hyphen joins words, it does not hide them: `note-<machine>-cpu` still names the machine.
    const source = word ? `(?<!${WORD_CHAR})${body}(?!${WORD_CHAR})` : body;
    return {
      id: `owner-term-${String(index + 1)}`,
      kind: term.kind,
      pattern: new RegExp(source, term.caseSensitive === true ? 'g' : 'gi'),
    };
  });
}

export function parseTerms(raw: string, where: string): TermsFile {
  const value: unknown = JSON.parse(raw);
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${where}: must be an object`);
  const { terms, rigs } = value as { terms?: unknown; rigs?: unknown };
  if (!Array.isArray(terms)) throw new Error(`${where}: "terms" must be an array`);
  const kinds = new Set(['machine', 'hostname', 'path', 'project', 'lan-ip']);
  const parsed = terms.map((entry: unknown, index): OwnerTerm => {
    const term = entry as Partial<OwnerTerm>;
    if (typeof term.term !== 'string' || term.term.trim().length < 2)
      throw new Error(`${where}: terms[${String(index)}] needs a "term" of 2 or more characters`);
    if (typeof term.kind !== 'string' || !kinds.has(term.kind))
      throw new Error(`${where}: terms[${String(index)}].kind must be one of ${[...kinds].join(', ')}`);
    return {
      term: term.term,
      kind: term.kind,
      ...(term.caseSensitive === undefined ? {} : { caseSensitive: (term.caseSensitive as unknown) === true }),
      ...(term.word === undefined ? {} : { word: (term.word as unknown) !== false }),
      ...(typeof term.public === 'string' ? { public: term.public } : {}),
    };
  });
  let rigMap: Record<string, string> | undefined;
  if (rigs !== undefined) {
    if (typeof rigs !== 'object' || rigs === null) throw new Error(`${where}: "rigs" must be an object`);
    rigMap = {};
    for (const [key, rig] of Object.entries(rigs)) {
      if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error(`${where}: rig key ${key} must be UPPER_SNAKE`);
      if (typeof rig !== 'string') throw new Error(`${where}: rigs.${key} must be a string`);
      rigMap[key] = rig;
    }
  }
  return rigMap === undefined ? { terms: parsed } : { terms: parsed, rigs: rigMap };
}

/** The owner's terms, or none when the file is absent (a public checkout). */
export function readTerms(root: string, file: string = path.join(root, TERMS_FILE)): TermsFile {
  if (!existsSync(file)) return { terms: [] };
  return parseTerms(readFileSync(file, 'utf8'), toPosix(path.relative(root, file)) || file);
}

// ── the public names ──

/** `word` in the spelling `like` has: all capitals, a first capital, or as it is given. */
function spelledLike(word: string, like: string): string {
  if (!/[a-z]/i.test(like)) return word;
  if (like.length > 1 && like === like.toUpperCase()) return word.toUpperCase();
  if (/^[A-Z]/.test(like)) return word.slice(0, 1).toUpperCase() + word.slice(1);
  return word;
}

/**
 * `text` as the public snapshot has it: each owner term that has a public name reads as that name, and each address
 * on a home network as one on another private range. The private tree keeps its real names (they are what its notes
 * mean); the snapshot is scanned after this, so whatever it does not cover still stops a release.
 */
export function neutralise(text: string, terms: readonly OwnerTerm[]): string {
  let out = text;
  ownerRules(terms).forEach((rule, index) => {
    const name = terms[index]?.public;
    if (name !== undefined) out = out.replace(rule.pattern, (found) => spelledLike(name, found));
  });
  // Also as a regular expression in a test has it, its dots escaped.
  return out.replace(
    /\b192(\\*\.)168(\\*\.\d{1,3}\\*\.\d{1,3})\b/g,
    (_found, dot: string, rest: string) => `10${dot}20${rest}`,
  );
}

// ── scanning ──

export function scanText(file: string, text: string, rules: readonly Rule[]): InfraFinding[] {
  const findings: InfraFinding[] = [];
  const lines = text.split('\n');
  for (const rule of rules) {
    if (rule.skipFile?.(file) === true) continue;
    lines.forEach((line, index) => {
      rule.pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = rule.pattern.exec(line)) !== null) {
        if (match[0].length === 0) rule.pattern.lastIndex += 1;
        if (rule.ignore?.(match) === true) continue;
        findings.push({ file, line: index + 1, kind: rule.kind, rule: rule.id });
        break; // one finding per rule per line is enough to fix it
      }
    });
  }
  return findings;
}

export function scanPathName(file: string, rules: readonly Rule[]): InfraFinding[] {
  const findings: InfraFinding[] = [];
  for (const rule of rules) {
    if (rule.kind === 'email' || rule.kind === 'ssh-public-key') continue;
    rule.pattern.lastIndex = 0;
    const match = rule.pattern.exec(file);
    if (match !== null && rule.ignore?.(match) !== true)
      findings.push({ file, line: 0, kind: rule.kind, rule: rule.id });
  }
  return findings;
}

/** Larger files are lockfiles or binaries. */
const MAX_BYTES = 4 * 1024 * 1024;

/** The tracked files plus untracked, non-ignored ones (git), or every file under a plain folder (a snapshot). */
/**
 * The root .gitignore as matchers, for a tree with no .git (a check-generators copy): its build output and caches are
 * not the tree. Enough of gitignore for this repository's file: `dir/`, `/anchored`, `a/b`, `*` and `**` globs, `!`.
 */
export function gitignoreMatcher(text: string): (posix: string, isDir: boolean) => boolean {
  const rules = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const negate = line.startsWith('!');
      let body = negate ? line.slice(1) : line;
      const dirOnly = body.endsWith('/');
      if (dirOnly) body = body.slice(0, -1);
      const anchored = body.includes('/');
      if (body.startsWith('/')) body = body.slice(1);
      const glob = body
        .split('**')
        .map((part) =>
          part
            .replace(/[.+^${}()|[\]\\]/g, '\\$&')
            .replace(/\*/g, '[^/]*')
            .replace(/\?/g, '[^/]'),
        )
        .join('.*');
      return { negate, dirOnly, anchored, pattern: new RegExp(`^${glob}$`) };
    });
  return (posix, isDir) => {
    let ignored = false;
    for (const rule of rules) {
      if (rule.dirOnly && !isDir) continue;
      const subject = rule.anchored ? posix : posix.slice(posix.lastIndexOf('/') + 1);
      if (rule.pattern.test(subject)) ignored = !rule.negate;
    }
    return ignored;
  };
}

export function listFiles(root: string): string[] {
  if (existsSync(path.join(root, '.git'))) {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    return [...new Set(out.split('\0').filter(Boolean))].sort();
  }
  const gitignore = path.join(root, '.gitignore');
  const ignored = gitignoreMatcher(existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '');
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      const posix = toPosix(path.relative(root, absolute));
      if (entry.name === '.git' || ignored(posix, entry.isDirectory())) continue;
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) files.push(posix);
    }
  };
  walk(root);
  return files.sort();
}

export interface ScanResult {
  readonly findings: InfraFinding[];
  readonly scanned: number;
  readonly ownerTerms: number;
}

/**
 * `asPublished`: each file is read as the snapshot will write it (`neutralise`), so only what that misses is found.
 * The default in a tree whose terms have public names (the private one, which the snapshot rewrites); a tree with
 * none (a public checkout) is read as it is, and so is the snapshot itself.
 */
export function checkPrivateInfra(
  root: string = REPO_ROOT,
  options: { readonly termsFile?: string; readonly asPublished?: boolean } = {},
): ScanResult {
  const terms = readTerms(root, options.termsFile ?? path.join(root, TERMS_FILE));
  const asPublished = options.asPublished ?? terms.terms.some((term) => term.public !== undefined);
  const rules = [...GENERIC_RULES, ...ownerRules(terms.terms)];
  const findings: InfraFinding[] = [];
  let scanned = 0;
  for (const file of listFiles(root)) {
    if (isNeverShip(file)) continue;
    findings.push(...scanPathName(file, rules));
    const absolute = path.join(root, file);
    let size: number;
    try {
      const stat = statSync(absolute);
      if (!stat.isFile()) continue;
      size = stat.size;
    } catch {
      continue; // deleted in the working tree
    }
    if (size > MAX_BYTES) continue;
    const bytes = readFileSync(absolute);
    if (bytes.includes(0)) continue; // binary
    scanned += 1;
    const text = bytes.toString('utf8');
    findings.push(...scanText(file, asPublished ? neutralise(text, terms.terms) : text, rules));
  }
  return { findings, scanned, ownerTerms: terms.terms.length };
}

export function formatFindings(findings: readonly InfraFinding[]): string[] {
  return findings.map((finding) => {
    const where = finding.line === 0 ? `${finding.file} (path)` : `${finding.file}:${String(finding.line)}`;
    return `  ${where}  ${finding.kind}`;
  });
}

function main(): void {
  const { values } = parseArgs({ options: { root: { type: 'string' }, terms: { type: 'string' } } });
  const root = values.root === undefined ? REPO_ROOT : path.resolve(values.root);
  const started = performance.now();
  const termsFile = values.terms === undefined ? undefined : path.resolve(values.terms);
  const { findings, scanned, ownerTerms } = checkPrivateInfra(root, termsFile === undefined ? {} : { termsFile });
  const ms = Math.round(performance.now() - started);
  const owner = ownerTerms === 0 ? 'generic rules only (no owner terms file)' : `${String(ownerTerms)} owner terms`;
  if (findings.length === 0) {
    console.log(`check-private-infra: nothing private in ${String(scanned)} files, ${owner} (${String(ms)} ms)`);
    return;
  }
  console.error(`check-private-infra: ${String(findings.length)} finding(s), ${owner}:`);
  for (const line of formatFindings(findings)) console.error(line);
  console.error(
    'fix: in mock data use a neutral name; in prose say what it is ("the Linux build host"); a default the owner ' +
      'needs comes from scripts/private-infra-rigs.ts. Only NEVER_SHIP files (docs/release.md) are left out.',
  );
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
