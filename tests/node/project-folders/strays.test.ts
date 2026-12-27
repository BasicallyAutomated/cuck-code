/**
 * A1.23 on a REAL Node tool host: a session that leaves a file in the home folder and one in the temp folder through
 * its commands is reported for both, with its session; files that were already there, files inside a project folder
 * and another process's files written between calls are not; a declared write outside is listed too. Ending a
 * session removes its own scratch and nothing of another session's; the sweep removes old scratch but never a live
 * session's. The CLI's local records say the same.
 */
import { mkdir, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  endLocalSession,
  localSessionFolder,
  readLocalRecords,
} from '../../../packages/cli/src/local/project-folder.ts';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import {
  nodeStrayWatch,
  removeSessionScratch,
  sweepOldScratch,
} from '../../../packages/cli/src/local/project-folder-node.ts';
import { DATA, LAYOUT, gated, makeBase, signal, type Base } from './fixture.ts';

const S1 = 'b1b1b1b1-0000-4000-8000-000000000001';
const S2 = 'b2b2b2b2-0000-4000-8000-000000000002';
let b: Base;
beforeEach(async () => {
  b = await makeBase();
});
afterEach(async () => {
  await b.cleanup();
});

describe('stray files', () => {
  it('a file left in the home folder and one in /tmp are both reported with their session; nothing else is', async () => {
    await writeFile(path.join(b.home, 'old.txt'), 'there before');
    const g = await gated({
      root: b.projectA,
      project: b.projectA,
      sessionId: S1,
      watch: [b.home, b.tmp],
      exclude: [],
    });
    // Another process writes into the temp folder between the session's calls: not the session's.
    await g.port.call({ tool: 'cmd.run', input: { command: 'true' } }, { signal: signal() });
    await writeFile(path.join(b.tmp, 'someone-else.log'), 'x');
    const run = await g.port.call(
      {
        tool: 'cmd.run',
        input: { command: `echo a > "${b.home}/export.csv"; echo b > "${b.tmp}/build.log"; echo c > notes.md` },
      },
      { signal: signal() },
    );
    expect(run.ok).toBe(true);
    expect(g.strays.map((s) => [path.basename(s.path), s.sessionId, s.via]).sort()).toEqual([
      ['build.log', S1, 'watch'],
      ['export.csv', S1, 'watch'],
    ]);
    // Reported once each, however many calls follow.
    await g.port.call({ tool: 'cmd.run', input: { command: 'true' } }, { signal: signal() });
    expect(g.strays).toHaveLength(2);
    await g.host.dispose();
  });

  it('a spawned process (what run_command uses) is looked at when its end is read, never while it runs', async () => {
    const g = await gated({
      root: b.projectA,
      project: b.projectA,
      sessionId: S1,
      watch: [b.home, b.tmp],
      exclude: [],
    });
    const spawned = await g.port.call(
      {
        tool: 'proc.spawn',
        input: { command: `sleep 0.4; echo a > "${b.home}/late.csv"; echo b > "${b.tmp}/late.log"` },
      },
      { signal: signal() },
    );
    expect(spawned.ok).toBe(true);
    const procId = spawned.ok ? spawned.output.procId : '';
    // Still running: nothing written yet, nothing reported.
    const early = await g.port.call({ tool: 'proc.read', input: { procId } }, { signal: signal() });
    expect(early.ok && early.output.state).toBe('running');
    expect(g.strays).toEqual([]);
    let state = 'running';
    for (let i = 0; i < 100 && state === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const read = await g.port.call({ tool: 'proc.read', input: { procId } }, { signal: signal() });
      state = read.ok ? read.output.state : 'failed';
    }
    expect(state).toBe('exited');
    expect(g.strays.map((s) => [path.basename(s.path), s.sessionId, s.via]).sort()).toEqual([
      ['late.csv', S1, 'watch'],
      ['late.log', S1, 'watch'],
    ]);
    // Reported once, however many reads follow.
    await g.port.call({ tool: 'proc.read', input: { procId } }, { signal: signal() });
    expect(g.strays).toHaveLength(2);
    await g.host.dispose();
  });

  it('a declared write outside that made a new file is listed; one over an existing file is not', async () => {
    await writeFile(path.join(b.home, 'existing.txt'), 'x');
    const g = await gated({ root: b.base, project: b.projectA, sessionId: S1, watch: [b.home], exclude: [] });
    g.grant.allowed = true;
    g.declarations.declare(b.home, 'The person asked for a copy on the desktop.', new Date());
    for (const name of ['new.txt', 'existing.txt']) {
      const result = await g.port.call(
        { tool: 'fs.write', input: { path: path.join(b.home, name), content: 'y', baseEtag: null } },
        { signal: signal() },
      );
      expect(result.ok, name).toBe(name === 'new.txt');
    }
    expect(g.strays.map((s) => [path.basename(s.path), s.via, s.reason])).toEqual([
      ['new.txt', 'declared', 'The person asked for a copy on the desktop.'],
    ]);
    await g.host.dispose();
  });
});

describe('scratch', () => {
  const scratchOf = (session: string) => path.join(b.projectA, DATA, 'scratch', session);

  it("ending a session removes its own scratch, never another session's", async () => {
    for (const session of [S1, S2]) {
      await mkdir(scratchOf(session), { recursive: true });
      await writeFile(path.join(scratchOf(session), 'tmp.1'), 'x');
    }
    expect(await removeSessionScratch(b.projectA, LAYOUT, S1)).toBe(true);
    expect(await readdir(path.join(b.projectA, DATA, 'scratch'))).toEqual([S2]);
    expect(await removeSessionScratch(b.projectA, LAYOUT, '../../outputs')).toBe(false);
    expect(await endLocalSession(b.projectA, DATA, S2)).toBe(true);
    expect(await readdir(path.join(b.projectA, DATA, 'scratch'))).toEqual([]);
  });

  it("the sweep removes scratch older than the retention, never a live session's or a newer one", async () => {
    const now = new Date('2026-11-16T12:00:00Z');
    const old = new Date(now.getTime() - 10 * 86_400_000);
    const S3 = 'b3b3b3b3-0000-4000-8000-000000000003';
    for (const session of [S1, S2, S3]) await mkdir(scratchOf(session), { recursive: true });
    await utimes(scratchOf(S1), old, old);
    await utimes(scratchOf(S2), old, old);
    const removed = await sweepOldScratch(b.projectA, LAYOUT, { retentionDays: 7, now, isLive: (id) => id === S2 });
    expect(removed).toEqual([S1]);
    expect((await readdir(path.join(b.projectA, DATA, 'scratch'))).sort()).toEqual([S2, S3].sort());
  });
});

describe("the CLI's local mode", () => {
  it('records outside writes and strays in its state folder, and sets TMPDIR to the session scratch', async () => {
    const state = path.join(b.base, 'state');
    await mkdir(state);
    const host = await createNodeToolHost({
      root: b.projectA,
      permissions: { mode: 'bypass', allowBypass: true, ask: () => Promise.resolve('allow_once') },
    });
    const folder = localSessionFolder(inProcessToolHost(host), S1, {
      projectFolder: b.projectA,
      dataFolder: DATA,
      stateDir: state,
      mayWriteOutside: () => Promise.resolve(false),
      watch: nodeStrayWatch([{ dir: b.home, skipHidden: true }], []),
    });
    await folder.port.call(
      {
        tool: 'cmd.run',
        input: { command: `mktemp >/dev/null; echo x > "${b.home}/left.txt"; echo y > "${b.home}/.cache"` },
      },
      { signal: signal() },
    );
    const records = await readLocalRecords(state);
    expect(records.map((r) => [r.type, path.basename(r.path)])).toEqual([['stray', 'left.txt']]);
    expect((await readdir(path.join(b.projectA, DATA, 'scratch', S1))).some((n) => n.startsWith('tmp.'))).toBe(true);
    expect((await stat(path.join(state, 'project-folders.jsonl'))).mode & 0o777).toBe(0o600);
    await host.dispose();
  });
});
