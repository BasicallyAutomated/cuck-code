/**
 * check-secrets (part of `pnpm check:static`) — fails when a secret is in the tree: a private key (PEM, OpenSSH,
 * PGP, the Tauri updater's minisign key, plain or base64 as `tauri signer generate` writes it), a cloud or API
 * token with a fixed, high-confidence shape, or a file that only ever holds secrets (`.env`, keystores, `.pem`,
 * `.p12`, `.key`). Fast and dependency-free: the tracked files plus untracked, non-ignored ones (so a secret fails
 * before it is committed), never history. CI also runs gitleaks over the whole history (docs/ci.md).
 *
 * A false positive: add `{ "path", "rule", "reason" }` to scripts/secrets-allow.json (`path` exact or a `/`-ending
 * prefix). The reason is required and shown in review. Never allowlist a real secret: rotate it, then remove it
 * from history.
 *
 * Usage: node scripts/check-secrets.ts [--root <dir>]
 */
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { scanPath, scanText, type SecretFinding } from '../packages/tool-host/src/policy/secrets.ts';
import { REPO_ROOT } from './lib/paths.ts';

// The rules live with the tool host's policy (one definition, shared with the git service's commit scan).
export {
  base64Prefix,
  SECRET_FILES,
  SECRET_RULES,
  scanPath,
  scanText,
  type SecretFinding,
  type SecretRule,
} from '../packages/tool-host/src/policy/secrets.ts';

export const ALLOW_FILE = 'scripts/secrets-allow.json';

/** Larger files are lockfiles, fixtures or binaries: skipped (gitleaks in CI still sees them). */
const MAX_BYTES = 2 * 1024 * 1024;

export interface AllowEntry {
  readonly path: string;
  readonly rule: string;
  readonly reason: string;
}

export function readAllowlist(root: string): AllowEntry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path.join(root, ALLOW_FILE), 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) throw new Error(`${ALLOW_FILE} must be an array`);
  return raw.map((entry: unknown, index) => {
    const value = entry as Partial<AllowEntry>;
    if (typeof value.path !== 'string' || typeof value.rule !== 'string' || typeof value.reason !== 'string')
      throw new Error(`${ALLOW_FILE}[${String(index)}] needs string "path", "rule" and "reason"`);
    if (value.reason.trim().length < 10) throw new Error(`${ALLOW_FILE}[${String(index)}]: give a real reason`);
    return { path: value.path, rule: value.rule, reason: value.reason };
  });
}

function allowed(finding: SecretFinding, allow: readonly AllowEntry[]): boolean {
  return allow.some(
    (entry) =>
      entry.rule === finding.rule &&
      (entry.path === finding.file || (entry.path.endsWith('/') && finding.file.startsWith(entry.path))),
  );
}

function listFiles(root: string): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return [...new Set(out.split('\0').filter(Boolean))].sort();
}

export function checkSecrets(root: string = REPO_ROOT): { findings: SecretFinding[]; scanned: number } {
  const allow = readAllowlist(root);
  const findings: SecretFinding[] = [];
  let scanned = 0;
  for (const file of listFiles(root)) {
    findings.push(...scanPath(file));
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
    findings.push(...scanText(file, bytes.toString('utf8')));
  }
  return { findings: findings.filter((finding) => !allowed(finding, allow)), scanned };
}

function main(): void {
  const { values } = parseArgs({ options: { root: { type: 'string' } } });
  const root = values.root === undefined ? REPO_ROOT : path.resolve(values.root);
  const started = performance.now();
  const { findings, scanned } = checkSecrets(root);
  const ms = Math.round(performance.now() - started);
  if (findings.length === 0) {
    console.log(`check-secrets: no secrets in ${String(scanned)} files (${String(ms)} ms)`);
    return;
  }
  console.error(`check-secrets: ${String(findings.length)} possible secret(s):`);
  for (const finding of findings) {
    const where = finding.line === 0 ? finding.file : `${finding.file}:${String(finding.line)}`;
    console.error(`  ${where}  ${finding.rule} (${finding.description})`);
  }
  console.error(
    `fix: remove it and rotate it (it is compromised once pushed). A false positive: add { "path", "rule", "reason" } to ${ALLOW_FILE}.`,
  );
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
