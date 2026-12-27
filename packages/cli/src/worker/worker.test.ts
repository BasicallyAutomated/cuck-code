/**
 * The worker's own pieces (A3.1): the device key (0600, refused when others may read it; a signature binds its
 * purpose, nonce and subject), the disk journal (replay after a crash, a torn last line, `lost` after a restart),
 * the root confinement of sessions and the connect URL.
 */
import { appendFile, chmod, mkdtemp, mkdir, realpath, rm, stat, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { signedPayload, verifySignature } from '../../../tool-host/src/wire/worker-auth.ts';
import { hostFactory, isInside } from './command.ts';
import { connectUrl } from './connection.ts';
import { loadIdentity, newIdentity, saveIdentity } from './identity.ts';
import { fileJournal } from './journal.ts';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function temp(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-worker-')));
  dirs.push(dir);
  return dir;
}

describe('the device key', () => {
  it('is stored 0600, refused when others may read it, and signs what the hub verifies', async () => {
    const dir = path.join(await temp(), 'worker');
    const identity = await newIdentity('https://hub.example');
    await saveIdentity(dir, { ...identity.stored, machineId: 'm_1' });
    if (process.platform !== 'win32') expect((await stat(path.join(dir, 'identity.json'))).mode & 0o777).toBe(0o600);
    const loaded = await loadIdentity(dir);
    expect(loaded?.stored.machineId).toBe('m_1');
    const payload = signedPayload('connect', 'nonce-1', { machineId: 'm_1' });
    const signature = await identity.sign(payload);
    expect(await verifySignature(identity.stored.publicKey, payload, signature)).toBe(true);
    // The signature proves nothing for another nonce, another machine, or the pairing purpose.
    expect(
      await verifySignature(
        identity.stored.publicKey,
        signedPayload('connect', 'nonce-2', { machineId: 'm_1' }),
        signature,
      ),
    ).toBe(false);
    expect(
      await verifySignature(
        identity.stored.publicKey,
        signedPayload('connect', 'nonce-1', { machineId: 'm_2' }),
        signature,
      ),
    ).toBe(false);
    expect(
      await verifySignature(
        identity.stored.publicKey,
        signedPayload('pair', 'nonce-1', { code: 'm_1', publicKey: 'x' }),
        signature,
      ),
    ).toBe(false);
    const other = await newIdentity('https://hub.example');
    expect(await verifySignature(other.stored.publicKey, payload, signature)).toBe(false);
    if (process.platform !== 'win32') {
      await chmod(path.join(dir, 'identity.json'), 0o644);
      await expect(loadIdentity(dir)).rejects.toThrow(/chmod 600/);
    }
  });
});

describe('the disk journal', () => {
  it('replays after a crash: running and done become lost on restart; a torn line records nothing', async () => {
    const file = path.join(await temp(), 'journal.jsonl');
    const first = await fileJournal(file);
    await first.openSession({ type: 'session.open', s: 's1', root: '/p', permissionMode: 'plan' });
    await first.take('s1', 'a');
    await first.take('s1', 'b');
    await first.done('s1', 'b');
    await first.take('s1', 'c');
    await first.ack('s1', 'c');
    await first.close();
    await appendFile(file, '{"op":"take","s":"s1","id":"torn"');
    const second = await fileJournal(file);
    expect((await second.load()).entries).toEqual([
      { s: 's1', id: 'a', state: 'running' },
      { s: 's1', id: 'b', state: 'done' },
    ]);
    await second.markLost();
    await second.take('s1', 'd');
    await second.close();
    const third = await fileJournal(file);
    const state = await third.load();
    expect(state.entries).toEqual([
      { s: 's1', id: 'a', state: 'lost' },
      { s: 's1', id: 'b', state: 'lost' },
      { s: 's1', id: 'd', state: 'running' },
    ]);
    expect(state.sessions.map((session) => session.s)).toEqual(['s1']);
    await third.closeSession('s1');
    expect(await third.load()).toEqual({ entries: [], sessions: [] });
    await third.close();
  });
});

describe('session roots', () => {
  it('opens a session only inside an allowed root, symlinks resolved', async () => {
    const base = await temp();
    const allowed = path.join(base, 'projects');
    const elsewhere = path.join(base, 'secret');
    await mkdir(path.join(allowed, 'app'), { recursive: true });
    await mkdir(elsewhere);
    // A directory junction on Windows (no privilege needed); the type is ignored elsewhere.
    await symlink(elsewhere, path.join(allowed, 'sneaky'), 'junction');
    expect(isInside(allowed, path.join(allowed, 'app'))).toBe(true);
    expect(isInside(allowed, `${allowed}-evil`)).toBe(false);
    const create = hostFactory([allowed], false, process.env);
    const host = await create({
      type: 'session.open',
      s: 'x',
      root: path.join(allowed, 'app'),
      permissionMode: 'plan',
    });
    await host.dispose();
    await expect(create({ type: 'session.open', s: 'y', root: elsewhere, permissionMode: 'plan' })).rejects.toThrow();
    await expect(
      create({ type: 'session.open', s: 'z', root: path.join(allowed, 'sneaky'), permissionMode: 'plan' }),
    ).rejects.toThrow();
    await expect(
      create({ type: 'session.open', s: 'b', root: path.join(allowed, 'app'), permissionMode: 'bypass' }),
    ).rejects.toThrow();
  });

  it('builds the connect URL from the hub URL', () => {
    expect(connectUrl('https://hub.example/app?x=1')).toBe('wss://hub.example/v1/machines/connect');
    expect(connectUrl('http://10.0.0.5:4000')).toBe('ws://10.0.0.5:4000/v1/machines/connect');
  });
});
