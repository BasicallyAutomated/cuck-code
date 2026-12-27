/**
 * The app folder's lock and attach file (L.10), in one process with stand-ins for the OS's process table. The real
 * processes (a second launcher attaching, a SIGKILLed holder taken over, the two mutants) are in
 * packages/cli/test/one-engine.test.ts.
 */
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ATTACH_FILE, readAttach, removeAttach, writeAttach, type AttachInfo } from './attach.ts';
import { openAppEngine, type BootedEngine } from './engine.ts';
import { breakStaleLock, claimLock, ENGINE_LOCK, judgeLock, ownRecord, readLock, tryCreateLock } from './lock.ts';
import { pidAlive, processStartOf } from './process.ts';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
async function scratch(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'app-folder-'));
  dirs.push(dir);
  return dir;
}

const TOKEN = 'a'.repeat(64);
const attachOf = (instance: string, port = 4321): AttachInfo => ({
  v: 1,
  port,
  token: TOKEN,
  pid: process.pid,
  instance,
  version: '0.1.0',
  modules: ['local'],
});

describe('the lock', () => {
  it('is taken once: a second create on the same folder gets nothing', async () => {
    const dir = await scratch();
    const first = await tryCreateLock(dir, ownRecord('1'));
    expect(first).not.toBeNull();
    expect(await tryCreateLock(dir, ownRecord('1'))).toBeNull();
    if (process.platform !== 'win32') expect((await stat(path.join(dir, ENGINE_LOCK))).mode & 0o777).toBe(0o600);
    await first?.release();
    expect(await readLock(dir)).toBeNull();
  });

  it('names this process with its own start time (Linux)', () => {
    const record = ownRecord('1');
    expect(record.pid).toBe(process.pid);
    if (process.platform === 'linux') expect(record.start).toMatch(/^\d+$/);
    expect(pidAlive(process.pid)).toBe(true);
    expect(processStartOf(process.pid)).toBe(record.start);
  });

  it('judges a dead pid, a reused pid and an old unreadable file stale; a live one and a fresh write not', () => {
    const record = { ...ownRecord('1'), pid: 4242, start: '100' };
    const seen = { raw: JSON.stringify(record), record, ageMs: 1 };
    expect(judgeLock(seen, { pidAlive: () => true, startOf: () => '100' })).toBe('live');
    expect(judgeLock(seen, { pidAlive: () => false, startOf: () => '100' })).toBe('stale');
    // The id now belongs to another process (it started at another time).
    expect(judgeLock(seen, { pidAlive: () => true, startOf: () => '999' })).toBe('stale');
    // No start time to compare (Windows): alive is live.
    const windows = { ...seen, record: { ...record, start: null } };
    expect(judgeLock(windows, { pidAlive: () => true, startOf: () => null })).toBe('live');
    expect(judgeLock({ raw: '', record: null, ageMs: 1 }, {})).toBe('starting');
    expect(judgeLock({ raw: '', record: null, ageMs: 60_000 }, {})).toBe('stale');
  });

  it('takes over a stale lock, but never deletes one that changed since it was judged', async () => {
    const dir = await scratch();
    const dead = { ...ownRecord('1'), pid: 2 ** 22 + 7, start: '1' };
    await writeFile(path.join(dir, ENGINE_LOCK), JSON.stringify(dead), { mode: 0o600 });
    const seen = await readLock(dir);
    expect(seen && judgeLock(seen)).toBe('stale');
    // Another launcher took it over in between: the old judgement must not remove the new lock.
    await writeFile(path.join(dir, ENGINE_LOCK), JSON.stringify(ownRecord('1')));
    expect(await breakStaleLock(dir, seen?.raw ?? '')).toBe(false);
    expect(await readLock(dir)).not.toBeNull();
    // As judged: removed, and the claim then holds the folder.
    await writeFile(path.join(dir, ENGINE_LOCK), JSON.stringify(dead));
    const claim = await claimLock(dir, { version: '1' });
    expect(claim.kind).toBe('holder');
    expect((await readLock(dir))?.record?.pid).toBe(process.pid);
  });

  it('clears a breaker left by a launcher killed mid-takeover', async () => {
    const dir = await scratch();
    const breaker = path.join(dir, 'engine.lock.break');
    await writeFile(breaker, '1');
    const old = new Date(Date.now() - 60_000);
    await utimes(breaker, old, old);
    expect(await breakStaleLock(dir, 'x')).toBe(false);
    await expect(stat(breaker)).rejects.toThrow();
  });

  it('names the live holder instead of taking it', async () => {
    const dir = await scratch();
    await writeFile(path.join(dir, ENGINE_LOCK), JSON.stringify({ ...ownRecord('1'), pid: 4242, start: null }));
    const claim = await claimLock(dir, { version: '1', pidAlive: () => true });
    expect(claim.kind).toBe('held');
  });
});

describe('the attach file', () => {
  it('is written whole and 0600, read back, and removed only by its own holder', async () => {
    const dir = await scratch();
    await writeAttach(dir, attachOf('instance-one'));
    if (process.platform !== 'win32') expect((await stat(path.join(dir, ATTACH_FILE))).mode & 0o777).toBe(0o600);
    expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    expect(await readAttach(dir)).toEqual(attachOf('instance-one'));
    await removeAttach(dir, 'instance-two');
    expect(await readAttach(dir)).not.toBeNull();
    await removeAttach(dir, 'instance-one');
    expect(await readAttach(dir)).toBeNull();
  });

  it('refuses one that does not parse', async () => {
    const dir = await scratch();
    await writeFile(path.join(dir, ATTACH_FILE), '{"v":1,"port":"x"}');
    expect(await readAttach(dir)).toBeNull();
  });
});

describe('openAppEngine', () => {
  const booted = (port: number, stops: string[]): BootedEngine => ({
    port,
    token: TOKEN,
    modules: ['local'],
    stop: () => {
      stops.push(String(port));
      return Promise.resolve();
    },
  });

  it('the first boots and publishes; the next attaches to it without booting; stop gives the folder back', async () => {
    const dir = await scratch();
    const stops: string[] = [];
    let boots = 0;
    const boot = () => {
      boots += 1;
      return Promise.resolve(booted(5000 + boots, stops));
    };
    const first = await openAppEngine({ dir, version: '1', boot, probe: () => Promise.resolve(true) });
    expect(first.role).toBe('holder');
    const second = await openAppEngine({ dir, version: '1', boot, probe: () => Promise.resolve(true) });
    expect(second.role).toBe('attached');
    expect(second.attach.port).toBe(first.attach.port);
    expect(boots).toBe(1);
    if (first.role === 'holder') await first.stop();
    expect(stops).toEqual(['5001']);
    expect(await readLock(dir)).toBeNull();
    expect(await readAttach(dir)).toBeNull();
  });

  it('does not attach to an attach file a dead holder left (another instance)', async () => {
    const dir = await scratch();
    const lock = await tryCreateLock(dir, { ...ownRecord('1'), pid: 4242, start: null });
    await writeAttach(dir, attachOf('someone-else'));
    const opened = openAppEngine({
      dir,
      version: '1',
      boot: () => Promise.resolve(booted(1, [])),
      probe: () => Promise.resolve(true),
      pidAlive: () => true,
      attachTimeoutMs: 300,
    });
    // Held by a live pid whose engine never wrote ITS attach file, with a start time to compare: an error, never a
    // second engine. (pid 4242's start time cannot be read here, so the record says null: the grace applies; the
    // lock is fresh, so it is not stale either.)
    await expect(opened).rejects.toThrow(/does not answer/);
    await lock?.release();
    expect(JSON.parse(await readFile(path.join(dir, ATTACH_FILE), 'utf8'))).toMatchObject({ instance: 'someone-else' });
  });
});
