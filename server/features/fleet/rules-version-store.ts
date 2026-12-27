/**
 * The rules rollout's state as a JSON file (ledger A3.30): what the server reads at start and at each admission once
 * the file has changed, and what the one-command rollback (./rules-version-cli.ts) writes. Written whole to a temporary
 * file and renamed, so a reader never sees half of it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RolloutChange, RolloutState, RolloutStore } from './rules-version-rollout.ts';

function isChange(value: unknown): value is RolloutChange {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['at'] === 'string' &&
    typeof v['by'] === 'string' &&
    typeof v['from'] === 'number' &&
    typeof v['to'] === 'number' &&
    (v['kind'] === 'rollout' || v['kind'] === 'rollback')
  );
}

/** The file's state, or null when it is missing or not a rollout state (a broken file never stops admission). */
export function parseRollout(text: string): RolloutState | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const history = v['history'];
  if (typeof v['active'] !== 'number' || !(v['previous'] === null || typeof v['previous'] === 'number')) return null;
  if (!Array.isArray(history) || !history.every(isChange)) return null;
  return { active: v['active'], previous: v['previous'], history };
}

/** What identifies one write of the file: each save renames a new file in, so its inode changes even within a tick. */
const signature = (file: string): string => {
  const stat = statSync(file);
  return `${String(stat.ino)}:${String(stat.mtimeMs)}:${String(stat.size)}`;
};

export function fileRolloutStore(file: string): RolloutStore {
  let seen = '';
  const read = (): RolloutState | null => (existsSync(file) ? parseRollout(readFileSync(file, 'utf8')) : null);
  return {
    load: () => {
      seen = existsSync(file) ? signature(file) : '';
      return Promise.resolve(read());
    },
    save: (state) => {
      mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${String(process.pid)}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
      renameSync(tmp, file);
      seen = signature(file);
      return Promise.resolve();
    },
    peek: () => {
      if (!existsSync(file)) return undefined;
      const now = signature(file);
      if (now === seen) return undefined;
      seen = now;
      return read();
    },
  };
}
