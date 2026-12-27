/**
 * Checkpoints as hidden git refs (A2.20): the Node host with `checkpoints: { sessionId }` keeps every checkpoint as a
 * commit under `refs/cuck/checkpoints/<session>/<n>`. The conformance case (restore what changed, delete what was
 * created, unknown ids not found) holds over it, and so does what only the git store can promise: the ref is hidden
 * from the history, the person's index is untouched, binary and ignored files come back, and a NEW host on the same
 * folder (a restarted sandbox) still restores them.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, unlink, utimes, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost, type NodeToolHost } from '../src/node/index.ts';
import type { ToolName, ToolOutput } from '../src/protocol/tools.ts';

const dirs: string[] = [];
const hosts: NodeToolHost[] = [];

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.dispose();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    },
  });

async function repo(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-ckpt-'));
  dirs.push(dir);
  await mkdir(path.join(dir, 'src'));
  await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 1;\nexport const b = 2;\n');
  await writeFile(path.join(dir, '.gitignore'), 'build/\n');
  await writeFile(path.join(dir, 'logo.bin'), new Uint8Array([0x89, 0x50, 0x00, 0xff, 0x0a, 0x0d]));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

async function host(root: string, sessionId = 's1'): Promise<NodeToolHost> {
  const created = await createNodeToolHost({
    root,
    permissions: { mode: 'bypass', allowBypass: true },
    checkpoints: { sessionId },
    pty: null,
  });
  hosts.push(created);
  return created;
}

async function ok<T extends ToolName>(target: NodeToolHost, tool: T, input: unknown): Promise<ToolOutput<T>> {
  const result = await target.call({ id: `${tool}-${String(Math.random())}`, tool, input });
  if (!result.ok) throw new Error(`${tool}: ${result.error.code} ${result.error.message}`);
  return result.output;
}

async function failCode(target: NodeToolHost, tool: ToolName, input: unknown): Promise<string> {
  const result = await target.call({ id: `${tool}-x`, tool, input });
  if (result.ok) throw new Error(`${tool} succeeded`);
  return result.error.code;
}

describe('git checkpoints', () => {
  it('restores what changed and deletes what was created (the conformance case)', async () => {
    const root = await repo();
    const target = await host(root);
    const read = await ok(target, 'fs.read', { path: 'src/a.ts' });
    await ok(target, 'fs.edit', {
      path: 'src/a.ts',
      baseEtag: read.etag,
      edits: [{ oldText: 'a = 1', newText: 'a = 10' }],
    });
    const checkpoint = await ok(target, 'checkpoint.create', { label: 'before more', paths: ['created.txt'] });
    expect(checkpoint.checkpointId).toBe('s1/1');
    expect(checkpoint.files.map((file) => [file.path, file.existed])).toEqual([
      ['created.txt', false],
      ['src/a.ts', true],
    ]);
    const again = await ok(target, 'fs.read', { path: 'src/a.ts' });
    await ok(target, 'fs.edit', {
      path: 'src/a.ts',
      baseEtag: again.etag,
      edits: [{ oldText: 'b = 2', newText: 'b = 20' }],
    });
    await ok(target, 'fs.write', { path: 'created.txt', content: 'later\n' });
    const restored = await ok(target, 'checkpoint.restore', { checkpointId: checkpoint.checkpointId });
    expect(restored).toMatchObject({ restored: ['src/a.ts'], deleted: ['created.txt'] });
    expect(await readFile(path.join(root, 'src/a.ts'), 'utf8')).toBe('export const a = 10;\nexport const b = 2;\n');
    expect(await failCode(target, 'fs.read', { path: 'created.txt' })).toBe('not_found');
    expect((await ok(target, 'checkpoint.list', {})).checkpoints.map((entry) => entry.label)).toEqual(['before more']);
    expect(await failCode(target, 'checkpoint.restore', { checkpointId: 'cp-unknown' })).toBe('not_found');
  });

  it('lands under a hidden ref and never in the history, the branches or the index', async () => {
    const root = await repo();
    const target = await host(root);
    await writeFile(path.join(root, 'staged.txt'), 'staged\n');
    git(root, 'add', 'staged.txt');
    const indexBefore = git(root, 'diff', '--cached', '--name-only');
    await writeFile(path.join(root, 'untracked.txt'), 'new\n');
    await ok(target, 'checkpoint.create', { label: 'one' });
    await ok(target, 'checkpoint.create', { label: 'two' });

    expect(git(root, 'for-each-ref', '--format=%(refname)', 'refs/cuck/').trim().split('\n')).toEqual([
      'refs/cuck/checkpoints/s1/1',
      'refs/cuck/checkpoints/s1/2',
    ]);
    // Not in the log, not on any branch or tag; the person's staging area is exactly as it was.
    expect(git(root, 'log', '--format=%s').trim()).toBe('init');
    expect(git(root, 'log', '--branches', '--tags', '--remotes', '--format=%s').trim()).toBe('init');
    expect(git(root, 'branch', '--format=%(refname:short)').trim()).toBe('main');
    expect(git(root, 'diff', '--cached', '--name-only')).toBe(indexBefore);
    // The snapshot is the whole tree, untracked files included, with HEAD as its parent.
    const tree = git(root, 'ls-tree', '-r', '--name-only', 'refs/cuck/checkpoints/s1/2').trim().split('\n');
    expect(tree).toEqual(expect.arrayContaining(['src/a.ts', 'staged.txt', 'untracked.txt', 'logo.bin']));
    expect(git(root, 'rev-parse', 'refs/cuck/checkpoints/s1/2^').trim()).toBe(git(root, 'rev-parse', 'HEAD').trim());
  });

  it('brings back binary and ignored files, and a new host on the folder still restores them', async () => {
    const root = await repo();
    const first = await host(root);
    await mkdir(path.join(root, 'build'));
    await ok(first, 'fs.write', { path: 'build/out.txt', content: 'generated v1\n' });
    const checkpoint = await ok(first, 'checkpoint.create', { label: 'with build', paths: ['logo.bin'] });
    await writeFile(path.join(root, 'logo.bin'), new Uint8Array([1, 2, 3]));
    await writeFile(path.join(root, 'build/out.txt'), 'generated v2\n');
    await first.dispose();

    const second = await host(root);
    expect((await ok(second, 'checkpoint.list', {})).checkpoints.map((entry) => entry.checkpointId)).toEqual(['s1/1']);
    await ok(second, 'checkpoint.restore', { checkpointId: checkpoint.checkpointId });
    expect([...(await readFile(path.join(root, 'logo.bin')))]).toEqual([0x89, 0x50, 0x00, 0xff, 0x0a, 0x0d]);
    expect(await readFile(path.join(root, 'build/out.txt'), 'utf8')).toBe('generated v1\n');
  });

  it("keeps each session's checkpoints apart", async () => {
    const root = await repo();
    const one = await host(root, 'one');
    const two = await host(root, 'two');
    const mine = await ok(one, 'checkpoint.create', { label: 'mine' });
    await ok(two, 'checkpoint.create', { label: 'theirs' });
    expect((await ok(two, 'checkpoint.list', {})).checkpoints.map((entry) => entry.label)).toEqual(['theirs']);
    expect(await failCode(two, 'checkpoint.restore', { checkpointId: mine.checkpointId })).toBe('not_found');
  });

  it('numbers checkpoints made at the same time without losing one', async () => {
    const root = await repo();
    const target = await host(root);
    const made = await Promise.all(
      [1, 2, 3, 4].map((n) => ok(target, 'checkpoint.create', { label: `c${String(n)}` })),
    );
    expect(new Set(made.map((entry) => entry.checkpointId)).size).toBe(4);
    expect((await ok(target, 'checkpoint.list', {})).checkpoints).toHaveLength(4);
  });

  it('writes the same tree a fresh index would, after edits, a new file and a deletion', async () => {
    const root = await repo();
    const target = await host(root);
    await ok(target, 'checkpoint.create', { label: 'first' });
    await writeFile(path.join(root, 'src/a.ts'), 'export const a = 100;\n');
    await writeFile(path.join(root, 'src/new.ts'), 'export const n = 1;\n');
    await unlink(path.join(root, 'logo.bin'));
    await ok(target, 'checkpoint.create', { label: 'second' });

    const fresh = path.join(root, '.git', 'fresh.index');
    const withFresh = (...args: string[]): string =>
      execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_INDEX_FILE: fresh } });
    withFresh('read-tree', 'HEAD');
    withFresh('add', '-A', '--', '.');
    expect(git(root, 'rev-parse', 'refs/cuck/checkpoints/s1/2^{tree}').trim()).toBe(withFresh('write-tree').trim());
  });

  it("reuses the session index's stat data, so a file that looks unchanged is not read again", async () => {
    // Git compares only size and mtime here (no ctime or inode), so a same-size rewrite with its old mtime put back
    // looks unchanged. A checkpoint that reuses the index keeps the old blob (nothing was re-read); one that reset the
    // index (plain `read-tree <parent>`) re-hashed every tracked file and would pick up the new bytes.
    const root = await repo();
    git(root, 'config', 'core.checkStat', 'minimal');
    git(root, 'config', 'core.trustctime', 'false');
    const file = path.join(root, 'src/a.ts');
    const past = new Date('2020-01-01T00:00:00Z');
    await utimes(file, past, past);
    const target = await host(root);
    await ok(target, 'checkpoint.create', { label: 'first' });
    await writeFile(file, 'export const a = 3;\nexport const b = 4;\n');
    await utimes(file, past, past);
    await ok(target, 'checkpoint.create', { label: 'second' });

    const blob = (n: number): string => git(root, 'rev-parse', `refs/cuck/checkpoints/s1/${String(n)}:src/a.ts`).trim();
    expect(blob(2)).toBe(blob(1));
  });
});
