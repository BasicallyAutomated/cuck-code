/**
 * The session's scratch folder stays out of git (found 2026-11-28: every session's `.cuckcode/scratch/<id>` showed as
 * untracked work in `git status`, where an agent's `git add -A` would commit it): the server makes it and lists its
 * parent in the checkout's `.git/info/exclude`, once, through `scratchKept`.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ToolHostPort } from '@cuckcode/agent-runtime';
import { excludeFromGit, scratchKept } from './outside-host.ts';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const repo = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'scratch-exclude-'));
  folders.push(dir);
  execFileSync('git', ['init', '-q', dir]);
  return dir;
};

const status = (dir: string): string => execFileSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' });

const unused = new Proxy({} as ToolHostPort, {
  get: () => () => Promise.reject(new Error('the scratch write never reaches the inner host')),
});

describe('the scratch folder is kept out of git', () => {
  it('lists the scratch folders once in .git/info/exclude, so git status shows nothing of them', async () => {
    const dir = repo();
    const scratch = '.cuckcode/scratch/session-1';
    const host = scratchKept(unused, dir, scratch);
    const write = { tool: 'fs.write', input: { path: `${scratch}/.keep`, content: '', createDirs: true } } as const;
    await host.call(write, { signal: new AbortController().signal });
    await scratchKept(unused, dir, '.cuckcode/scratch/session-2').call(
      {
        tool: 'fs.write',
        input: { path: '.cuckcode/scratch/session-2/.keep', content: '', createDirs: true },
      } as never,
      { signal: new AbortController().signal },
    );
    const exclude = readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8');
    expect(exclude.split('\n').filter((line) => line === '/.cuckcode/scratch/')).toHaveLength(1);
    expect(status(dir)).toBe('');
  });

  it('touches nothing where there is no .git folder of its own', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'scratch-exclude-plain-'));
    folders.push(dir);
    await excludeFromGit(dir, '.cuckcode/scratch');
    expect(() => readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8')).toThrow();
  });
});
