/**
 * The public release snapshot (docs/release.md): one commit's tracked files, minus NEVER_SHIP, with the
 * SNAPSHOT_REPLACEMENTS written in and the owner's names made neutral (`neutralise`), then scanned for secrets and
 * private infrastructure. The owner's quoted messages, the "owner" before a day and the ids of private chats and
 * reports are taken out on the way (owner-words.ts). It writes a folder and nothing else: no git history goes with it (the public repo gets a fresh one), and pushing it is AR.11's step.
 *
 *   node scripts/private-infra-snapshot.ts                       a dry run: build into a temp folder, scan, remove it
 *   node scripts/private-infra-snapshot.ts --out <dir>           build into <dir> (must not exist) and keep it
 *   node scripts/private-infra-snapshot.ts --private-out <dir>   also copy the NEVER_SHIP files into <dir>: the content
 *                                                                of the private deployment repo (docs/release.md)
 *   --rev <commit>   the commit to snapshot (default HEAD; uncommitted work never ships)
 *
 * The scan uses the owner's terms from the SOURCE tree (the snapshot has none, by construction). Exit 1 on any
 * finding (by file, line and kind only) or when a NEVER_SHIP path is in the output.
 */
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  lstatSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { scanPath, scanText, type SecretFinding } from '../packages/tool-host/src/policy/secrets.ts';
import { readAllowlist } from './check-secrets.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { ownerWordsLeft, recordMarksLeft, withoutOwnerWords, withoutRecordMarks } from './owner-words.ts';
import {
  checkPrivateInfra,
  formatFindings,
  isNeverShip,
  listFiles,
  neutralise,
  NEVER_SHIP,
  readTerms,
  SNAPSHOT_REPLACEMENTS,
  TERMS_FILE,
  type InfraFinding,
} from './private-infra.ts';

export interface SnapshotResult {
  readonly out: string;
  /** Files written into the snapshot (replacements included). */
  readonly shipped: readonly string[];
  /** Tracked files left out (NEVER_SHIP). */
  readonly leftOut: readonly string[];
  readonly replaced: readonly string[];
  readonly infra: readonly InfraFinding[];
  readonly secrets: readonly SecretFinding[];
  /** `file:line` of each quoted message of the owner's that is still there. */
  readonly quotes: readonly string[];
  /** `file:line` of each mark of a private record that is still there (who decided a thing and when, a chat's id). */
  readonly records: readonly string[];
  /** NEVER_SHIP paths found in the output (always empty unless the builder is broken). */
  readonly leaked: readonly string[];
}

const git = (root: string, args: readonly string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

function trackedAt(root: string, rev: string): string[] {
  return git(root, ['ls-tree', '-r', '-z', '--name-only', rev]).split('\0').filter(Boolean).sort();
}

/** Extracts `rev` (or only `paths` of it) into `dir`, as git has it (git archive: modes and symlinks included). */
function extract(root: string, rev: string, dir: string, paths: readonly string[] = []): void {
  mkdirSync(dir, { recursive: true });
  const holder = mkdtempSync(path.join(tmpdir(), 'snapshot-tar-'));
  try {
    const tar = path.join(holder, 'files.tar');
    execFileSync('git', ['archive', '--format=tar', '-o', tar, rev, ...(paths.length > 0 ? ['--', ...paths] : [])], {
      cwd: root,
    });
    execFileSync('tar', ['-xf', tar, '-C', dir]);
  } finally {
    rmSync(holder, { recursive: true, force: true });
  }
}

function removeEmptyDirs(dir: string): boolean {
  let empty = true;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory() && removeEmptyDirs(absolute)) rmSync(absolute, { recursive: true });
    else empty = false;
  }
  return empty;
}

/** check:secrets' rules and its reviewed allowlist (scripts/secrets-allow.json, which ships with the snapshot). */
function scanSecrets(dir: string): SecretFinding[] {
  const allow = readAllowlist(dir);
  const allowed = (finding: SecretFinding): boolean =>
    allow.some(
      (entry) =>
        entry.rule === finding.rule &&
        (entry.path === finding.file || (entry.path.endsWith('/') && finding.file.startsWith(entry.path))),
    );
  const findings: SecretFinding[] = [];
  for (const file of listFiles(dir)) {
    findings.push(...scanPath(file));
    const absolute = path.join(dir, file);
    const stat = lstatSync(absolute);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) continue;
    const bytes = readFileSync(absolute);
    if (bytes.includes(0)) continue;
    findings.push(...scanText(file, bytes.toString('utf8')));
  }
  return findings.filter((finding) => !allowed(finding));
}

/** Markdown whose links to files that did not ship are their words alone: a public reader has no such page. */
export function withoutDeadLinks(file: string, text: string, leftOut: (target: string) => boolean): string {
  return text.replace(/(?<!!)\[([^\]\n]+)\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g, (link, words: string, target: string) =>
    !/^[a-z]+:/i.test(target) && leftOut(path.posix.join(path.posix.dirname(file), target)) ? words : link,
  );
}

export function buildSnapshot(options: {
  readonly root?: string;
  readonly rev?: string;
  readonly out: string;
  readonly privateOut?: string;
}): SnapshotResult {
  const root = options.root ?? REPO_ROOT;
  const rev = git(root, ['rev-parse', '--verify', `${options.rev ?? 'HEAD'}^{commit}`]).trim();
  if (existsSync(options.out)) throw new Error(`snapshot: ${options.out} exists; give a new folder`);
  const tracked = trackedAt(root, rev);
  const shipped = tracked.filter((file) => !isNeverShip(file));
  const leftOut = tracked.filter((file) => isNeverShip(file));
  extract(root, rev, options.out);
  for (const file of leftOut) rmSync(path.join(options.out, file), { force: true });
  removeEmptyDirs(options.out);

  const { terms } = readTerms(root);
  const quotes: string[] = [];
  const records: string[] = [];
  for (const file of listFiles(options.out)) {
    const target = path.join(options.out, file);
    const stat = lstatSync(target);
    if (!stat.isFile()) continue;
    const bytes = readFileSync(target);
    if (bytes.includes(0)) continue;
    const text = bytes.toString('utf8');
    const linked = file.endsWith('.md') ? withoutDeadLinks(file, text, isNeverShip) : text;
    const unquoted = withoutOwnerWords(file, neutralise(linked, terms));
    const neutral = withoutRecordMarks(file, unquoted);
    if (neutral !== text) writeFileSync(target, neutral);
    // Before the marks go: a quotation left in is found by the owner's name and the day in front of it.
    quotes.push(...ownerWordsLeft(unquoted).map((line) => `${file}:${String(line)}`));
    records.push(...recordMarksLeft(file, neutral).map((line) => `${file}:${String(line)}`));
  }

  const replaced: string[] = [];
  for (const [file, replace] of Object.entries(SNAPSHOT_REPLACEMENTS)) {
    if (!leftOut.includes(file)) continue;
    const original = git(root, ['show', `${rev}:${file}`]);
    const target = path.join(options.out, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, neutralise(replace(original), terms));
    replaced.push(file);
  }

  if (options.privateOut !== undefined) {
    if (existsSync(options.privateOut)) throw new Error(`snapshot: ${options.privateOut} exists; give a new folder`);
    if (leftOut.length > 0) extract(root, rev, options.privateOut, leftOut);
    else mkdirSync(options.privateOut, { recursive: true });
  }

  const outFiles = listFiles(options.out);
  const leaked = outFiles.filter((file) => isNeverShip(file) && !replaced.includes(file));
  // The source tree's owner terms (the snapshot has none, by construction); the replacements are scanned too.
  const scan = checkPrivateInfra(options.out, { termsFile: path.join(root, TERMS_FILE), asPublished: false });
  const replacedFindings = replaced.flatMap((file) =>
    checkTextOfReplacement(options.out, file, path.join(root, TERMS_FILE)),
  );
  return {
    out: options.out,
    shipped: [...shipped, ...replaced].sort(),
    leftOut,
    replaced,
    infra: [...scan.findings, ...replacedFindings],
    secrets: scanSecrets(options.out),
    quotes,
    records,
    leaked,
  };
}

/** checkPrivateInfra skips NEVER_SHIP paths, and a replacement has one: scan its public content on its own. */
function checkTextOfReplacement(out: string, file: string, termsFile: string): InfraFinding[] {
  const holder = mkdtempSync(path.join(tmpdir(), 'snapshot-replacement-'));
  try {
    const copy = path.join(holder, 'replacement', path.basename(file));
    mkdirSync(path.dirname(copy), { recursive: true });
    writeFileSync(copy, readFileSync(path.join(out, file)));
    return checkPrivateInfra(holder, { termsFile, asPublished: false }).findings.map((finding) => ({
      ...finding,
      file,
    }));
  } finally {
    rmSync(holder, { recursive: true, force: true });
  }
}

function main(): void {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, 'private-out': { type: 'string' }, rev: { type: 'string' } },
  });
  const dryRun = values.out === undefined;
  const out = dryRun
    ? path.join(mkdtempSync(path.join(tmpdir(), 'public-snapshot-')), 'tree')
    : path.resolve(values.out ?? '');
  const privateOut = values['private-out'] === undefined ? undefined : path.resolve(values['private-out']);
  let result: SnapshotResult;
  try {
    result = buildSnapshot({
      out,
      ...(values.rev === undefined ? {} : { rev: values.rev }),
      ...(privateOut === undefined ? {} : { privateOut }),
    });
  } finally {
    if (dryRun) rmSync(path.dirname(out), { recursive: true, force: true });
  }
  console.log(
    `snapshot: ${String(result.shipped.length)} files ship, ${String(result.leftOut.length)} left out ` +
      `(${NEVER_SHIP.join(', ')}), ${String(result.replaced.length)} replaced (${result.replaced.join(', ') || 'none'})` +
      (dryRun ? '; dry run, folder removed' : `; written to ${out}`) +
      (privateOut === undefined ? '' : `; private files in ${privateOut}`),
  );
  const { infra, secrets, quotes, records, leaked } = result;
  const bad = [infra, secrets, quotes, records, leaked].reduce((sum, found) => sum + found.length, 0);
  if (bad === 0) {
    console.log('snapshot: no secrets, no private infrastructure, no NEVER_SHIP path in the output');
    return;
  }
  for (const line of formatFindings(infra)) console.error(line);
  for (const finding of secrets) console.error(`  ${finding.file}:${String(finding.line)}  secret (${finding.rule})`);
  for (const at of quotes) console.error(`  ${at}  a quoted message of the owner's`);
  for (const at of records) console.error(`  ${at}  the owner before a day, or the id of a private chat or report`);
  for (const file of leaked) console.error(`  ${file}  NEVER_SHIP path in the output`);
  console.error(`snapshot: ${String(bad)} finding(s): the snapshot must not be published`);
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
