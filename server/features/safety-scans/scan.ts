/**
 * The safety scan itself (A4b.8): over a whole tree (an import, a manual scan) or over what a commit adds.
 *
 *  - Secrets: the one set of secret shapes `pnpm check:secrets` and the git service use
 *    (packages/tool-host/src/policy/secrets.ts), over every text file of the tree (or the lines a commit adds) and
 *    every path. `.git` and `node_modules` are not walked; a file over 1 MiB or with a NUL byte is not read.
 *  - Advisories: every lockfile outside node_modules (./lockfile.ts) against the offline database (./advisories.ts).
 *  - Licences: each locked package's declared licence (the lockfile's, else the installed package.json's), classed by
 *    ./licences.ts; nothing declared is `unknown`.
 *
 * Each finding takes the policy's action; an `off` finding is not reported. The verdict is `block` when any finding
 * blocks, `warn` when any warns, else `pass`. A finding never holds the secret, only where it is and which rule.
 */
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import type { SafetyFinding, SafetyPolicy, SafetyVerdict } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { scanPath, scanText } from '../../../packages/tool-host/src/policy/secrets.ts';
import { advisoriesFor, affects, type AdvisoryRange } from './advisories.ts';
import { licenceClassOf } from './licences.ts';
import { LOCKFILES, lockedPackages, type LockedPackage } from './lockfile.ts';
import { advisoryAction, licenceAction } from './policy.ts';

export interface ScanRules {
  readonly secrets: boolean;
  readonly advisories: boolean;
  readonly licences: boolean;
  /** Whether a blocking finding blocks (a mutant reports it and lets it through). */
  readonly enforce: boolean;
}

export const SCAN_RULES: ScanRules = { secrets: true, advisories: true, licences: true, enforce: true };

export interface ScanResult {
  readonly verdict: SafetyVerdict;
  readonly findings: readonly SafetyFinding[];
  readonly filesScanned: number;
  readonly packagesScanned: number;
  readonly advisoryDbAt: Date | null;
}

const MAX_TEXT = 1024 * 1024;
const MAX_FILES = 200_000;
const SKIP_DIRS: ReadonlySet<string> = new Set(['.git', 'node_modules']);

/** Every regular file under `root` (relative, `/`-separated), links never followed, .git and node_modules skipped. */
export async function filesUnder(root: string): Promise<string[]> {
  const out: string[] = [];
  const queue = [''];
  while (queue.length > 0 && out.length < MAX_FILES) {
    const rel = queue.pop() ?? '';
    const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) queue.push(child);
      } else if (entry.isFile()) out.push(child);
    }
  }
  return out.sort();
}

async function readText(file: string): Promise<string | null> {
  const info = await lstat(file).catch(() => null);
  if (info === null || !info.isFile() || info.size > MAX_TEXT) return null;
  const buffer = await readFile(file);
  return buffer.includes(0) ? null : buffer.toString('utf8');
}

async function installedLicence(lockDir: string, name: string): Promise<string | null> {
  const text = await readText(path.join(lockDir, 'node_modules', name, 'package.json'));
  if (text === null) return null;
  try {
    const json = JSON.parse(text) as { readonly license?: unknown };
    if (typeof json.license === 'string') return json.license;
    const typed = json.license as { readonly type?: unknown } | undefined;
    return typeof typed?.type === 'string' ? typed.type : null;
  } catch {
    return null;
  }
}

export function verdictOf(findings: readonly SafetyFinding[], rules: ScanRules): SafetyVerdict {
  if (rules.enforce && findings.some((finding) => finding.action === 'block')) return 'block';
  return findings.length > 0 ? 'warn' : 'pass';
}

/** The advisory and licence findings of the lockfiles among `files` (relative to `root`). */
export async function scanLockfiles(
  db: Kysely<CoreTables>,
  root: string,
  files: readonly string[],
  policy: SafetyPolicy,
  rules: ScanRules,
): Promise<{ findings: SafetyFinding[]; packages: number; advisoryDbAt: Date | null }> {
  const locks: { file: string; packages: readonly LockedPackage[] }[] = [];
  for (const file of files) {
    if (!LOCKFILES.has(path.posix.basename(file)) || file.split('/').includes('node_modules')) continue;
    const text = await readText(path.join(root, file));
    if (text !== null) locks.push({ file, packages: lockedPackages(file, text) });
  }
  const names = locks.flatMap((lock) => lock.packages.map((pkg) => pkg.name));
  const { byPackage, importedAt } = await advisoriesFor(db, rules.advisories ? names : []);
  const findings: SafetyFinding[] = [];
  let packages = 0;
  for (const lock of locks) {
    const seen = new Set<string>();
    for (const pkg of lock.packages) {
      const key = `${pkg.name}@${pkg.version}`;
      if (seen.has(key)) continue;
      seen.add(key);
      packages += 1;
      for (const advisory of rules.advisories ? (byPackage.get(pkg.name) ?? []) : []) {
        if (!affects(advisory.ranges as AdvisoryRange[], advisory.versions as string[], pkg.version)) continue;
        const action = advisoryAction(policy, advisory.severity);
        if (action === 'off') continue;
        findings.push({
          kind: 'advisory',
          action,
          file: lock.file,
          packageName: pkg.name,
          version: pkg.version,
          advisoryId: advisory.id,
          severity: advisory.severity,
          summary: advisory.summary,
        });
      }
      if (!rules.licences) continue;
      const licence = pkg.licence ?? (await installedLicence(path.join(root, path.posix.dirname(lock.file)), pkg.name));
      const licenceClass = licenceClassOf(licence);
      const action = licenceAction(policy, licenceClass);
      if (action !== 'off') {
        findings.push({ kind: 'licence', action, file: lock.file, packageName: pkg.name, licence, licenceClass });
      }
    }
  }
  return { findings, packages, advisoryDbAt: importedAt };
}

/** A whole tree (an import's planned files, a project's working copy). */
export async function scanTree(
  db: Kysely<CoreTables>,
  root: string,
  policy: SafetyPolicy,
  rules: ScanRules = SCAN_RULES,
  /** Only these files (relative, `/`-separated: what an import will copy); default every file under `root`. */
  only?: readonly string[],
): Promise<ScanResult> {
  const files =
    only === undefined
      ? await filesUnder(root)
      : only.filter((file) => !file.split('/').some((part) => SKIP_DIRS.has(part))).sort();
  const findings: SafetyFinding[] = [];
  if (rules.secrets && policy.secrets !== 'off') {
    for (const file of files) {
      for (const hit of scanPath(file))
        findings.push({ kind: 'secret', action: policy.secrets, file, line: 0, rule: hit.rule });
      const text = await readText(path.join(root, file));
      if (text === null) continue;
      for (const hit of scanText(file, text)) {
        findings.push({ kind: 'secret', action: policy.secrets, file, line: hit.line, rule: hit.rule });
      }
    }
  }
  const locks = await scanLockfiles(db, root, files, policy, rules);
  findings.push(...locks.findings);
  return {
    verdict: verdictOf(findings, rules),
    findings,
    filesScanned: files.length,
    packagesScanned: locks.packages,
    advisoryDbAt: locks.advisoryDbAt,
  };
}
