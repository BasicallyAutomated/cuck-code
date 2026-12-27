/**
 * The cold snapshot and its restore (packaging/self-update/bin/{snapshot,restore}): the snapshot stops the service
 * first, copies the data folder except the projects and logs, writes a manifest and COMPLETE, leaves the service
 * stopped, and on a failure starts it again and leaves nothing; the restore refuses a damaged copy, moves the current
 * files aside (never deleting them), puts the copy back, and never touches the deploy record or the projects.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BIN, sandbox, siteFile, type Sandbox } from './harness.ts';

let box: Sandbox;
let site: string;
let data: string;
let snap: string;

const put = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(data, rel)), { recursive: true });
  writeFileSync(path.join(data, rel), text);
};
const read = (rel: string): string => readFileSync(path.join(data, rel), 'utf8');

beforeEach(() => {
  box = sandbox();
  data = path.join(box.dir, 'data');
  snap = path.join(box.dir, 'var/snapshots/cuckcode-appr_1.snapshot');
  mkdirSync(data, { recursive: true });
  put('cuck.db', 'rows v1');
  put('engine-journal.db', 'journal v1');
  put('storage/blob/a', 'blob');
  put('.hidden-key', 'key');
  put('self-deploy.json', '{"phase":"submitted"}');
  put('deploys.json', '{"runner":{}}');
  put('projects/p/file', 'on the share');
  put('logs/x.log', 'log');
  site = siteFile(box, {});
  writeFileSync(path.join(box.state, 'service'), 'running\n');
});
afterEach(() => {
  box.cleanup();
});

const snapshot = (env: Record<string, string> = {}) => box.run(path.join(BIN, 'snapshot'), ['--site', site, snap], env);
const restore = (env: Record<string, string> = {}) => box.run(path.join(BIN, 'restore'), ['--site', site, snap], env);

describe('snapshot (cold copy, planned only for a deploy that cannot be undone)', () => {
  it('stops the service, copies everything but the projects and logs, writes the manifest, stays stopped', () => {
    const ran = snapshot();
    expect(ran.status, ran.out).toBe(0);
    expect(box.service()).toBe('stopped');
    expect(box.dockerLog().some((l) => l.endsWith(' stop -t 5 serve'))).toBe(true);
    const entries = readdirSync(snap).sort();
    expect(entries).toEqual(
      [
        '.hidden-key',
        'COMPLETE',
        'manifest.sha256',
        'cuck.db',
        'deploys.json',
        'engine-journal.db',
        'self-deploy.json',
        'storage',
      ].sort(),
    );
    expect(readFileSync(path.join(snap, 'manifest.sha256'), 'utf8')).toMatch(/ {2}\.\/storage\/blob\/a$/m);
    expect(readFileSync(path.join(snap, 'COMPLETE'), 'utf8')).toMatch(/^files 6$/m);
    // A second run (the runner restarted after the copy) is a pass that changes nothing.
    const again = snapshot();
    expect(again.status).toBe(0);
    expect(again.out).toMatch(/already at/);
  });

  it('on a failure after the stop, starts the service again and leaves no partial copy', () => {
    const ran = snapshot({ FAKE_CP_FAIL: '1' });
    expect(ran.status).not.toBe(0);
    expect(box.service()).toBe('running');
    expect(existsSync(snap)).toBe(false);
  });

  it('refuses a snapshot path inside the data folder, or a relative one', () => {
    expect(box.run(path.join(BIN, 'snapshot'), ['--site', site, path.join(data, 'snap')]).status).toBe(2);
    expect(box.run(path.join(BIN, 'snapshot'), ['--site', site, 'snap']).status).toBe(2);
    expect(box.service()).toBe('running');
  });
});

describe('room for the snapshot (the disk is often shared with other services)', () => {
  const snaps = (): string => path.dirname(snap);
  /** A folder beside the snapshot, finished unless `from` is null; `age` in days orders them. */
  const beside = (name: string, from: string | null, age: number): string => {
    const dir = path.join(snaps(), name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'cuck.db'), 'old');
    if (from !== null) {
      const done = path.join(dir, 'COMPLETE');
      writeFileSync(done, `taken then\nfrom ${from}\nfiles 1\n`);
      const when = new Date(Date.now() - age * 86_400_000);
      utimesSync(done, when, when);
    }
    return dir;
  };
  /** A `df` that reports `free` KB, or plenty once `until` is gone. */
  const fakeDf = (free: number, until?: string): void => {
    const file = path.join(box.dir, 'fakes/df');
    const plenty = until === undefined ? '' : `[ -e '${until}' ] || free=99999999\n`;
    writeFileSync(file, `#!/bin/sh\nfree=${String(free)}\n${plenty}echo header\necho "disk 9 9 $free 9% /"\n`);
    chmodSync(file, 0o755);
  };

  it('refuses before it stops anything when the copy cannot fit, and says how much is missing', () => {
    fakeDf(1);
    const ran = snapshot();
    expect(ran.status).not.toBe(0);
    expect(ran.out).toMatch(/not enough room/);
    expect(box.service()).toBe('running');
    expect(box.dockerLog().some((l) => l.includes(' stop '))).toBe(false);
    expect(existsSync(snap)).toBe(false);
  });

  it('counts the reserve it must leave free, and not what the snapshot leaves out', () => {
    put('projects/p/big', 'x'.repeat(4_000_000));
    fakeDf(3_000);
    expect(snapshot().status).toBe(0);
    box.run('rm', ['-rf', snap]);
    writeFileSync(path.join(box.state, 'service'), 'running\n');
    writeFileSync(site, 'CCSU_SNAPSHOT_RESERVE_KB=3000\n', { flag: 'a' });
    expect(snapshot().status).not.toBe(0);
    expect(box.service()).toBe('running');
  });

  it('makes room by removing the oldest finished snapshots of this data folder, only as many as it needs', () => {
    const oldest = beside('cuckcode-a.snapshot', data, 9);
    const newer = beside('cuckcode-b.snapshot', data, 2);
    fakeDf(1, oldest);
    const ran = snapshot();
    expect(ran.status, ran.out).toBe(0);
    expect(existsSync(oldest)).toBe(false);
    expect(existsSync(newer)).toBe(true);
    expect(existsSync(path.join(snap, 'COMPLETE'))).toBe(true);
  });

  it('keeps the newest CCSU_SNAPSHOT_KEEP after a copy, and never touches what is not its own finished snapshot', () => {
    const own = [3, 2, 1].map((age) => beside(`cuckcode-${String(age)}.snapshot`, data, age));
    const others = [
      beside('other-1.snapshot', '/srv/other/data', 30),
      beside('cuckcode-unfinished.snapshot', null, 30),
      beside('cuckcode-3.snapshot.replaced-20261201T000000Z', data, 30),
    ];
    const ran = snapshot();
    expect(ran.status, ran.out).toBe(0);
    expect(own.map((dir) => existsSync(dir))).toEqual([false, false, true]);
    expect(others.every((dir) => existsSync(dir))).toBe(true);
    expect(existsSync(path.join(snap, 'COMPLETE'))).toBe(true);
  });

  it('refuses a setting that is not a number before it stops anything', () => {
    for (const line of ['CCSU_SNAPSHOT_KEEP=0', 'CCSU_SNAPSHOT_KEEP=two', 'CCSU_SNAPSHOT_RESERVE_KB=5G']) {
      const [key = '', value = ''] = line.split('=');
      const bad = siteFile(box, { [key]: value });
      expect(box.run(path.join(BIN, 'snapshot'), ['--site', bad, snap]).status, line).toBe(2);
      expect(box.service()).toBe('running');
    }
  });

  it('a failed copy removes no finished snapshot', () => {
    const own = [3, 2, 1].map((age) => beside(`cuckcode-${String(age)}.snapshot`, data, age));
    expect(snapshot({ FAKE_CP_FAIL: '1' }).status).not.toBe(0);
    expect(own.every((dir) => existsSync(dir))).toBe(true);
    expect(box.service()).toBe('running');
  });
});

describe('restore (only before the job reached deployed; a person decides after)', () => {
  it('puts the copy back, keeps the replaced files aside, never touches the deploy record or the projects', () => {
    expect(snapshot().status).toBe(0);
    // The new version ran: it changed the database, added a file, moved the deploy record on, wrote a project file.
    put('cuck.db', 'rows v2 (rebuilt table)');
    put('new-in-v2.db', 'v2 only');
    put('self-deploy.json', '{"phase":"rolling-back"}');
    put('projects/p/file', 'edited on the share');
    const ran = restore();
    expect(ran.status, ran.out).toBe(0);
    expect(read('cuck.db')).toBe('rows v1');
    expect(read('storage/blob/a')).toBe('blob');
    expect(existsSync(path.join(data, 'new-in-v2.db'))).toBe(false);
    expect(read('self-deploy.json')).toBe('{"phase":"rolling-back"}');
    expect(read('projects/p/file')).toBe('edited on the share');
    expect(read('logs/x.log')).toBe('log');
    const aside = readdirSync(path.dirname(snap)).find((n) => n.includes('.replaced-'));
    expect(aside).toBeDefined();
    const kept = path.join(path.dirname(snap), aside ?? '');
    expect(readFileSync(path.join(kept, 'cuck.db'), 'utf8')).toBe('rows v2 (rebuilt table)');
    expect(readFileSync(path.join(kept, 'new-in-v2.db'), 'utf8')).toBe('v2 only');
    expect(box.service()).toBe('stopped');
  });

  it('the negative control: with nothing protected, the same restore throws the open deploy record away', () => {
    expect(snapshot().status).toBe(0);
    put('self-deploy.json', '{"phase":"rolling-back"}');
    expect(restore({ CCSU_PROTECTED: 'none' }).status).toBe(0);
    expect(read('self-deploy.json')).toBe('{"phase":"submitted"}');
  });

  it('refuses a damaged or incomplete copy and changes nothing', () => {
    expect(snapshot().status).toBe(0);
    put('cuck.db', 'rows v2');
    chmodSync(path.join(snap, 'cuck.db'), 0o644);
    writeFileSync(path.join(snap, 'cuck.db'), 'tampered');
    const damaged = restore();
    expect(damaged.status).not.toBe(0);
    expect(damaged.out).toMatch(/incomplete or damaged/);
    expect(read('cuck.db')).toBe('rows v2');
    expect(box.service()).toBe('stopped');
  });

  it('puts the replaced files back when the copy fails midway', () => {
    expect(snapshot().status).toBe(0);
    put('cuck.db', 'rows v2');
    const ran = restore({ FAKE_CP_FAIL: '1' });
    expect(ran.status).not.toBe(0);
    expect(read('cuck.db')).toBe('rows v2');
    expect(read('engine-journal.db')).toBe('journal v1');
  });
});
