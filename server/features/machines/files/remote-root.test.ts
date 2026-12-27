/**
 * The command-only road's way into its root (./remote.ts › `enterRoot`), run by a real `sh` (2026-11-28: copy_files
 * into a folder not yet made on an AutoHUB agent answered a bare "exit 3"). A write makes the root; a listing, a size
 * or a hash of a missing root is "nothing there"; a read names the missing folder. The negative control is the old
 * `cd root || exit 3`, which fails the listing a copy starts with.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { enterRoot, LIST_SCRIPT, READ_SCRIPT, REMOVE_SCRIPT, SIZE_SCRIPT, TRUNCATE_SCRIPT } from './remote.ts';

const base = mkdtempSync(join(tmpdir(), 'cc-root-'));
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

function sh(prefix: string, script: string, env: Record<string, string>): { code: number; out: string } {
  try {
    const out = execFileSync('sh', ['-c', `exec 2>/dev/null\n${prefix}\n${script}`], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
    });
    return { code: 0, out };
  } catch (error) {
    const failed = error as { status: number; stdout: string };
    return { code: failed.status, out: failed.stdout };
  }
}

describe('into the root of a command-only road', () => {
  it('a missing root lists as nothing there, sizes as missing, and removes nothing', () => {
    const root = join(base, 'not-yet');
    expect(sh(enterRoot(LIST_SCRIPT, root), LIST_SCRIPT, { CC_P: '.', CC_X: '' })).toEqual({ code: 0, out: 'N\n' });
    expect(sh(enterRoot(SIZE_SCRIPT, root), SIZE_SCRIPT, { CC_P: 'a.py' })).toEqual({ code: 0, out: 'missing\n' });
    expect(sh(enterRoot(REMOVE_SCRIPT, root), REMOVE_SCRIPT, { CC_P: 'a.py' }).code).toBe(0);
    expect(existsSync(root)).toBe(false);
  });

  it('a write makes the root and its file', () => {
    const root = join(base, 'new', 'deep');
    expect(sh(enterRoot(TRUNCATE_SCRIPT, root), TRUNCATE_SCRIPT, { CC_P: 'x/a.py' }).code).toBe(0);
    expect(existsSync(join(root, 'x', 'a.py'))).toBe(true);
  });

  it('a read of a missing root names the folder', () => {
    const root = join(base, 'gone');
    expect(sh(enterRoot(READ_SCRIPT, root), READ_SCRIPT, { CC_P: 'a', CC_O: '0', CC_L: '1' })).toEqual({
      code: 3,
      out: `the folder ${root} does not exist there\n`,
    });
  });

  it('negative control: the old way in fails the listing a copy starts with', () => {
    const root = join(base, 'still-not');
    expect(sh(`cd '${root}' || exit 3`, LIST_SCRIPT, { CC_P: '.', CC_X: '' }).code).toBe(3);
  });
});
