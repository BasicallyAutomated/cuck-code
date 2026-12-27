/**
 * The secret scan every commit goes through first (A2.20): the lines the commit ADDS and the paths it adds, against
 * the one set of secret shapes `pnpm check:secrets` uses (packages/tool-host/src/policy/secrets.ts). Only what is
 * staged: a secret already in the history is `check:secrets`' and gitleaks' to find, not a reason to refuse an
 * unrelated commit.
 */
import { scanPath, scanText } from '../../../packages/tool-host/src/policy/secrets.ts';
import type { SecretHit } from './errors.ts';

/** The added lines of a `git diff -U0` per file (new path), with their line numbers in the new file. */
export function addedLines(diff: string): ReadonlyMap<string, readonly { line: number; text: string }[]> {
  const files = new Map<string, { line: number; text: string }[]>();
  let current: { line: number; text: string }[] | null = null;
  let next = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) {
      const target = raw.slice(4);
      if (target === '/dev/null') current = null;
      else {
        const name = target.startsWith('b/') ? target.slice(2) : target;
        current = files.get(name) ?? [];
        files.set(name, current);
      }
      continue;
    }
    if (raw.startsWith('@@')) {
      const match = /\+(\d+)(?:,\d+)?/.exec(raw);
      next = Number(match?.[1] ?? 0);
      continue;
    }
    if (current === null) continue;
    if (raw.startsWith('+')) {
      current.push({ line: next, text: raw.slice(1) });
      next += 1;
    } else if (raw.startsWith(' ')) next += 1;
  }
  return files;
}

/** The secrets in a staged diff and its added paths. */
export function scanStaged(diff: string, addedPaths: readonly string[]): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const file of addedPaths) for (const finding of scanPath(file)) hits.push({ file, line: 0, rule: finding.rule });
  for (const [file, lines] of addedLines(diff)) {
    for (const { line, text } of lines) {
      for (const finding of scanText(file, text)) hits.push({ file, line, rule: finding.rule });
    }
  }
  return hits;
}
