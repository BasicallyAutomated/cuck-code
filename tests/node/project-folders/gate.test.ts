/**
 * A1.22 on a REAL Node tool host: a write outside the project folder is refused without the permission, refused
 * without a stated reason, and goes through with both, every one reported with its path and reason; the decision is
 * by real path (a symlink out of the project is outside) and covers both ends of a move; a command's TMPDIR is the
 * session's scratch; a second project's session never writes into the first one's. Mutants:
 * scripts/verify/project-folders.ts.
 */
import { mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DATA, gated, makeBase, signal, type Base } from './fixture.ts';

const SESSION = 'a0a0a0a0-0000-4000-8000-000000000001';
let b: Base;

beforeEach(async () => {
  b = await makeBase();
});
afterEach(async () => {
  await b.cleanup();
});

const write = (port: Awaited<ReturnType<typeof gated>>['port'], file: string, content = 'x') =>
  port.call({ tool: 'fs.write', input: { path: file, content, createDirs: true } }, { signal: signal() });

describe('writes outside the project folder (a wide host: the whole base folder)', () => {
  it('is refused without the permission, logged with its path and no reason, and nothing is written', async () => {
    const g = await gated({ root: b.base, project: b.projectA, sessionId: SESSION });
    const outside = path.join(b.home, 'settings.json');
    const result = await write(g.port, outside);
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'permission_denied', details: { reason: 'outside_project' } },
    });
    await expect(stat(outside)).rejects.toThrow();
    expect(g.writes).toEqual([
      expect.objectContaining({ tool: 'fs.write', path: outside, reason: null, outcome: 'refused_no_permission' }),
    ]);
    await g.host.dispose();
  });

  it('with the permission but no reason: refused; with a declared reason: written and logged with it', async () => {
    const g = await gated({ root: b.base, project: b.projectA, sessionId: SESSION });
    g.grant.allowed = true;
    const outside = path.join(b.home, '.config', 'tool', 'settings.json');
    expect(await write(g.port, outside)).toMatchObject({ ok: false, error: { details: { reason: 'no_reason' } } });
    g.declarations.declare(
      path.join(b.home, '.config', 'tool'),
      'The tool reads its settings only from there.',
      new Date(),
    );
    expect(await write(g.port, outside, '{}')).toMatchObject({ ok: true });
    expect(await readFile(outside, 'utf8')).toBe('{}');
    expect(g.writes.map((w) => [w.outcome, w.reason])).toEqual([
      ['refused_no_reason', null],
      ['written', 'The tool reads its settings only from there.'],
    ]);
    await g.host.dispose();
  });

  it('a symlink inside the project that points out counts as outside (real paths, and the fs.stat walk)', async () => {
    await symlink(b.home, path.join(b.projectA, 'link'));
    for (const realPaths of [true, false]) {
      const g = await gated({ root: b.base, project: b.projectA, sessionId: SESSION, realPaths });
      const result = await write(g.port, path.join(b.projectA, 'link', `escaped-${String(realPaths)}.txt`));
      expect(result, `realPaths ${String(realPaths)}`).toMatchObject({
        ok: false,
        error: { code: 'permission_denied' },
      });
      await g.host.dispose();
    }
    expect(await readdir(b.home)).toEqual([]);
  });

  it('a move out of the project (rename) is checked at its destination, and one into it at its source', async () => {
    const g = await gated({ root: b.base, project: b.projectA, sessionId: SESSION });
    await writeFile(path.join(b.projectA, 'report.csv'), 'a,b');
    await writeFile(path.join(b.home, 'loose.txt'), 'x');
    const out = await g.port.call(
      { tool: 'fs.move', input: { from: path.join(b.projectA, 'report.csv'), to: path.join(b.home, 'report.csv') } },
      { signal: signal() },
    );
    expect(out).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
    const into = await g.port.call(
      {
        tool: 'fs.move',
        input: { from: path.join(b.home, 'loose.txt'), to: path.join(b.projectA, 'notes', 'loose.txt') },
      },
      { signal: signal() },
    );
    expect(into).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
    expect(await readdir(b.home)).toEqual(['loose.txt']);
    expect(g.writes.map((w) => w.path)).toEqual([path.join(b.home, 'report.csv'), path.join(b.home, 'loose.txt')]);
    await g.host.dispose();
  });

  it("a second project's session never writes into the first one's folder", async () => {
    await mkdir(path.join(b.projectA, 'notes'), { recursive: true });
    const g = await gated({ root: b.base, project: b.projectB, sessionId: SESSION });
    const result = await write(g.port, path.join(b.projectA, 'notes', 'from-b.md'));
    expect(result).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
    expect(await readdir(path.join(b.projectA, 'notes'))).toEqual([]);
    // Inside its own folder it writes as before.
    expect(await write(g.port, path.join(b.projectB, 'notes', 'mine.md'))).toMatchObject({ ok: true });
    await g.host.dispose();
  });

  it('a narrow host (the server: rooted at the project) cannot even name another project', async () => {
    const g = await gated({ root: b.projectB, project: b.projectB, sessionId: SESSION });
    const result = await write(g.port, path.join(b.projectA, 'x.md'));
    expect(result).toMatchObject({ ok: false });
    expect(await readdir(b.projectA)).toEqual([]);
    await g.host.dispose();
  });
});

describe('temporary files', () => {
  it("a command's TMPDIR, TMP and TEMP are the session's scratch, and its temp file lands there", async () => {
    const g = await gated({ root: b.projectA, project: b.projectA, sessionId: SESSION });
    const result = await g.port.call(
      { tool: 'cmd.run', input: { command: 'printf "%s|%s|%s\\n" "$TMPDIR" "$TMP" "$TEMP"; mktemp' } },
      { signal: signal() },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const scratch = path.join(b.projectA, DATA, 'scratch', SESSION);
    const [vars, made] = result.output.stdout.split('\n');
    expect(vars).toBe(`${scratch}|${scratch}|${scratch}`);
    expect(path.dirname(made ?? '')).toBe(scratch);
    expect((await readdir(scratch)).some((name) => name.startsWith('tmp.'))).toBe(true);
    await g.host.dispose();
  });
});
