/** A5.15 `/add-dir` and `/cd`: a call goes to the host that holds its path, and nothing else changes. */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LocalHost } from '../../src/host.ts';
import { DirectoryHost, placePath, routeCall } from '../../src/features/directories.ts';

const ROOTS = ['/work/app', '/work/docs'];

describe('placePath and routeCall', () => {
  it('sends an absolute path to the folder that holds it, as that folder’s relative path', () => {
    expect(placePath(ROOTS, { index: 0, sub: '' }, '/work/docs/guide/a.md')).toEqual({ index: 1, path: 'guide/a.md' });
    expect(placePath(ROOTS, { index: 0, sub: '' }, '/work/docs')).toEqual({ index: 1, path: '.' });
  });

  it('leaves an absolute path outside every folder with the first host, which refuses it', () => {
    expect(placePath(ROOTS, { index: 0, sub: '' }, '/etc/passwd')).toEqual({ index: 0, path: '/etc/passwd' });
    // /work/docs-old is not inside /work/docs (the prefix test needs the separator).
    expect(placePath(ROOTS, { index: 0, sub: '' }, '/work/docs-old/x')).toEqual({ index: 0, path: '/work/docs-old/x' });
  });

  it('with no folder added and no /cd the call is untouched (same object)', () => {
    const input = { path: 'src/a.ts' };
    const routed = routeCall(['/work/app'], { index: 0, sub: '' }, 'fs.read', input);
    expect(routed).toEqual({ index: 0, input });
    expect('input' in routed && routed.input).toBe(input);
  });

  it('a working directory prefixes relative paths and becomes the default path and cwd', () => {
    const cwd = { index: 0, sub: 'packages/x' };
    expect(routeCall(ROOTS, cwd, 'fs.read', { path: 'a.ts' })).toEqual({
      index: 0,
      input: { path: 'packages/x/a.ts' },
    });
    expect(routeCall(ROOTS, cwd, 'fs.grep', { pattern: 'q' })).toEqual({
      index: 0,
      input: { pattern: 'q', path: 'packages/x' },
    });
    expect(routeCall(ROOTS, cwd, 'cmd.run', { command: 'ls' })).toEqual({
      index: 0,
      input: { command: 'ls', cwd: 'packages/x' },
    });
  });

  it('refuses a call whose paths are in two folders', () => {
    const routed = routeCall(ROOTS, { index: 0, sub: '' }, 'fs.move', { from: '/work/docs/a.md', to: 'b.md' });
    expect(routed).toEqual({ error: expect.stringContaining('one folder') as string });
    // NEGATIVE CONTROL: both in the same folder is one call.
    expect(
      routeCall(ROOTS, { index: 0, sub: '' }, 'fs.move', { from: '/work/docs/a.md', to: '/work/docs/b.md' }),
    ).toEqual({
      index: 1,
      input: { from: 'a.md', to: 'b.md' },
    });
  });
});

function fakeHost(name: string, calls: string[]): LocalHost {
  const controllers: unknown[] = [];
  return {
    host: {} as LocalHost['host'],
    tools: {
      call: (call) => {
        calls.push(`${name}:${call.tool}:${JSON.stringify(call.input)}`);
        return Promise.resolve({ ok: true, output: {} } as never);
      },
    },
    rules: {} as LocalHost['rules'],
    observe: () => () => undefined,
    setController: (controller) => void controllers.push(controller),
    setMode: () => undefined,
    mode: 'ask',
    dispose: () => Promise.resolve(),
  };
}

describe('DirectoryHost', () => {
  // The host's folders are absolute paths of this platform (`C:\work\app` on Windows).
  const abs = (posix: string): string => path.resolve(posix);
  const folders = new Set(['/work/app', '/work/docs', '/work/app/src'].map(abs));
  const build = () => {
    const calls: string[] = [];
    const host = new DirectoryHost({
      primary: fakeHost('app', calls),
      primaryRoot: '/work/app',
      open: (root) => Promise.resolve(fakeHost(root, calls)),
      isDirectory: (candidate) => Promise.resolve(folders.has(candidate)),
    });
    return { host, calls };
  };

  it('adds a folder, refuses a missing one and a repeat, and routes calls to each host', async () => {
    const { host, calls } = build();
    expect((await host.add('/work/docs')).ok).toBe(true);
    expect(await host.add('/work/nope')).toMatchObject({ ok: false, failure: 'not-a-folder' });
    expect(await host.add('/work/docs')).toMatchObject({ ok: false, failure: 'already-added' });
    expect(host.directories).toEqual(['/work/app', '/work/docs'].map(abs));
    await host.tools.call({ id: '1', tool: 'fs.read', input: { path: '/work/docs/a.md' } });
    await host.tools.call({ id: '2', tool: 'fs.read', input: { path: 'src/a.ts' } });
    expect(calls).toEqual([`${abs('/work/docs')}:fs.read:{"path":"a.md"}`, 'app:fs.read:{"path":"src/a.ts"}']);
  });

  it('/cd moves into a folder inside a session folder only', async () => {
    const { host, calls } = build();
    expect((await host.cd('src')).ok).toBe(true);
    expect(host.cwd).toBe(abs('/work/app/src'));
    await host.tools.call({ id: '1', tool: 'fs.read', input: { path: 'a.ts' } });
    expect(calls).toEqual(['app:fs.read:{"path":"src/a.ts"}']);
    // NEGATIVE CONTROL: a folder outside every session folder is refused and nothing moved.
    expect((await host.cd('/work')).ok).toBe(false);
    expect(host.cwd).toBe(abs('/work/app/src'));
  });

  it('a cross-folder call answers invalid_input and runs nothing', async () => {
    const { host, calls } = build();
    await host.add('/work/docs');
    const result = await host.tools.call({ id: '1', tool: 'fs.move', input: { from: '/work/docs/a', to: 'b' } });
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(calls).toEqual([]);
  });
});
