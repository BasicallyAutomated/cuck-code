/**
 * verify-ssh-machines: SSH machines end to end on the REAL local engine (server/main.ts in a process of its own,
 * SQLite, the vault's app secret), through its HTTP routes, against a real unprivileged sshd (./testing/sshd.ts):
 *
 *  - the host keys are read without signing in, a draft is tested (whoami, uname, git, the folder) and saved;
 *  - the list shows it reachable at its ceiling (Direct), with its pinned fingerprint, and never the private key;
 *  - a command runs over SSH in its folder; a folder outside it is refused; Sandbox is refused (no containers);
 *  - a changed host key: the machine shows `host_key_changed` with the fingerprint it presents, a command is refused
 *    and nothing runs, until the new key is pinned; then it runs again;
 *  - a rebuilt machine (a new key and its folder gone): the re-pin is refused as `ssh_no_folder`, naming the folder,
 *    and nothing is pinned; asking for the folder to be made (`createFolder`) makes it there and pins the key;
 *  - Replace key (the sign-in credential, not the host key): a new key the machine does not accept yet fails its test
 *    (`auth_failed`) and the switch is refused with the old key kept (the control); added to authorized_keys over
 *    the current key's connection (once: a second add finds it there), it passes, the switch saves it, the old key's
 *    line is removed over the new key's connection, a command runs with the new key and the old key is refused; each
 *    step is a machine event. The sshd gives the sessions a throwaway HOME, so no real authorized_keys is touched;
 *  - revoke: it leaves the list and a command on it is refused.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, realpath, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  InstallSshMachineKeyResult,
  MachineEntry,
  MachinesData,
  RunMachineCommandResult,
  ScanSshMachineKeysResult,
  SettleSshMachineReplacedKeyResult,
  SshMachineKey,
  SshMachineTestResult,
} from '../../../../src/api/contract/index.ts';
import { sshdAvailable, startTestSshd, type TestSshd } from './testing/sshd.ts';

const READY = sshdAvailable() && process.platform !== 'win32';
const SERVER_ROOT = path.join(import.meta.dirname, '..', '..', '..');
const MAIN = path.join(SERVER_ROOT, 'main.ts');

const cleanups: (() => Promise<void>)[] = [];
let base = '';
let token = '';
let sshd: TestSshd;
let folder = '';
let dbFile = '';

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
async function api<T>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T; text: string }> {
  const response = await fetch(`${base}${url}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: (text === '' ? null : JSON.parse(text)) as T, text };
}

beforeAll(async () => {
  if (!READY) return;
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-ssh-machines-app-')));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  folder = path.join(dir, 'machine', 'projects');
  await mkdir(path.join(folder, 'demo'), { recursive: true });
  // Its sessions get a HOME of their own: Replace key edits ~/.ssh/authorized_keys there, never the person's own.
  sshd = await startTestSshd({ ownHome: true });
  cleanups.push(() => sshd.stop());
  token = randomBytes(32).toString('hex');
  const child = spawn(process.execPath, [MAIN], {
    env: {
      PATH: process.env['PATH'],
      HOME: dir,
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: token,
      DATABASE_URL: `sqlite:${(dbFile = path.join(dir, 'cuck.db'))}`,
      PROJECTS_ROOT: path.join(dir, 'projects'),
      NODE_ENV: 'production',
      MIGRATE_ON_START: 'true',
      LOG_LEVEL: 'silent',
      LAN_PORT: '0',
      LOCAL_VAULT_STORE: 'file',
    },
    cwd: SERVER_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => {
      resolve();
    });
  });
  cleanups.push(async () => {
    if (child.exitCode !== null) return;
    child.kill('SIGTERM');
    await exited;
  });
  const port = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`no engine-ready line: ${err.slice(-2000)}`));
    }, 60_000);
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match !== null) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`the engine exited (${String(code)}): ${err.slice(-2000)}`));
    });
  });
  base = `http://127.0.0.1:${String(port)}`;
}, 90_000);

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup().catch(() => undefined);
});

describe.skipIf(!READY)('SSH machines on the real engine', () => {
  let machineId = '';
  let draft: Record<string, unknown> = {};

  it('reads the host key, tests the draft and saves it, never answering the private key', async () => {
    const scanned = await api<ScanSshMachineKeysResult>('POST', '/v1/machines/ssh/host-keys', {
      host: '127.0.0.1',
      port: sshd.port,
    });
    expect(scanned.status).toBe(200);
    const line = (await sshd.hostKeyLine()).split(' ').slice(0, 2).join(' ');
    const key = scanned.body.keys.find((entry) => entry.line === line);
    expect(key).toBeDefined();
    draft = {
      host: '127.0.0.1',
      port: sshd.port,
      username: sshd.user,
      credential: { kind: 'key', privateKey: sshd.clientKey },
      hostKey: line,
      folder,
    };
    const tested = await api<SshMachineTestResult>('POST', '/v1/machines/ssh/test', draft);
    expect(tested.status).toBe(200);
    expect(tested.body).toMatchObject({ ok: true, user: sshd.user, folder });
    expect(tested.body.system).toMatch(/^Linux /);
    // A key the machine does not accept fails the test (the control) and is never saved.
    const refused = await api<SshMachineTestResult>('POST', '/v1/machines/ssh/test', {
      ...draft,
      credential: { kind: 'key', privateKey: sshd.strangerKey },
    });
    expect(refused.body).toMatchObject({ ok: false, problem: 'auth_failed' });
    const notSaved = await api<MachineEntry>('POST', '/v1/machines/ssh', {
      ...draft,
      credential: { kind: 'key', privateKey: sshd.strangerKey },
      name: 'stranger',
      ceiling: 'direct',
    });
    expect(notSaved.status).toBe(409);
    const created = await api<MachineEntry>('POST', '/v1/machines/ssh', { ...draft, name: 'box', ceiling: 'direct' });
    expect(created.status).toBe(200);
    machineId = created.body.id;
    expect(created.body.ssh).toMatchObject({ state: 'reachable', folder, auth: 'key', publicKey: null });
    expect(created.body.ssh?.hostKey.fingerprint).toBe(key?.fingerprint);
    const marker = sshd.clientKey.split('\n')[1] ?? 'unused';
    expect(created.text).not.toContain(marker);
    const list = await api<MachinesData>('GET', '/v1/machines');
    expect(list.text).not.toContain(marker);
    const entry = list.body.machines.find((machine) => machine.id === machineId);
    expect(entry).toMatchObject({ online: true, level: 'direct', sandboxes: false });
  });

  it('runs a command over SSH in its folder; a folder outside it and Sandbox are refused', async () => {
    const ran = await api<RunMachineCommandResult>('POST', `/v1/machines/${machineId}/commands`, {
      command: 'pwd; whoami',
      job: 'tool',
      root: path.join(folder, 'demo'),
    });
    expect(ran.status).toBe(200);
    expect(ran.body).toMatchObject({ road: 'ssh', ran: true, exitCode: 0 });
    expect(ran.body.output).toBe(`${path.join(folder, 'demo')}\n${sshd.user}\n`);
    const outside = await api<{ error: { code: string } }>('POST', `/v1/machines/${machineId}/commands`, {
      command: 'pwd',
      job: 'tool',
      root: path.dirname(folder),
    });
    expect(outside.status).toBe(400);
    const sandbox = await api<{ error: { code: string } }>('POST', `/v1/machines/${machineId}/commands`, {
      command: 'pwd',
      job: 'tool',
      level: 'sandbox',
      root: folder,
    });
    expect(sandbox.status).toBe(400);
    // A shell needs Full: refused at Direct, runs once the ceiling is Full.
    expect((await api('POST', `/v1/machines/${machineId}/commands`, { command: 'id', job: 'shell' })).status).toBe(403);
    expect((await api('PATCH', `/v1/machines/${machineId}`, { ceiling: 'full' })).status).toBe(200);
    const shell = await api<RunMachineCommandResult>('POST', `/v1/machines/${machineId}/commands`, {
      command: 'echo full',
      job: 'shell',
    });
    expect(shell.body).toMatchObject({ road: 'ssh', ran: true, output: 'full\n' });
  });

  it('a changed host key is refused, and nothing runs, until the new key is pinned', async () => {
    await sshd.rekey();
    const presented = (await sshd.hostKeyLine()).split(' ').slice(0, 2).join(' ');
    const tested = await api<MachineEntry>('POST', `/v1/machines/${machineId}/ssh/test`);
    expect(tested.status).toBe(200);
    expect(tested.body.ssh?.state).toBe('host_key_changed');
    const scanned = await api<ScanSshMachineKeysResult>('POST', '/v1/machines/ssh/host-keys', {
      host: '127.0.0.1',
      port: sshd.port,
    });
    const now = scanned.body.keys.find((key) => key.line === presented);
    expect(tested.body.ssh?.presentedFingerprint).toBe(now?.fingerprint);
    const marker = path.join(folder, `ran-${String(Date.now())}`);
    const blocked = await api<{ error: { code: string } }>('POST', `/v1/machines/${machineId}/commands`, {
      command: `touch ${marker}`,
      job: 'tool',
      root: folder,
    });
    expect(blocked.status).toBe(409);
    expect(await readdir(folder)).not.toContain(path.basename(marker));
    const repinned = await api<MachineEntry>('PATCH', `/v1/machines/${machineId}/ssh`, { hostKey: presented });
    expect(repinned.status).toBe(200);
    expect(repinned.body.ssh).toMatchObject({ state: 'reachable', presentedFingerprint: null });
    const ran = await api<RunMachineCommandResult>('POST', `/v1/machines/${machineId}/commands`, {
      command: `touch ${marker}`,
      job: 'tool',
      root: folder,
    });
    expect(ran.body).toMatchObject({ ran: true, exitCode: 0 });
  });

  it('a rebuilt machine: the re-pin names the missing folder, and making it there pins the key', async () => {
    const pinned = (await api<MachinesData>('GET', '/v1/machines')).body.machines.find(
      (machine) => machine.id === machineId,
    )?.ssh?.hostKey.fingerprint;
    await sshd.rekey();
    const presented = (await sshd.hostKeyLine()).split(' ').slice(0, 2).join(' ');
    await rename(folder, `${folder}-before-rebuild`);
    const refused = await api<{ error: { code: string; message: string } }>('PATCH', `/v1/machines/${machineId}/ssh`, {
      hostKey: presented,
    });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('ssh_no_folder');
    expect(refused.body.error.message).toContain(folder);
    // Nothing was pinned.
    const after = (await api<MachinesData>('GET', '/v1/machines')).body.machines.find(
      (machine) => machine.id === machineId,
    );
    expect(after?.ssh?.hostKey.fingerprint).toBe(pinned);
    const made = await api<MachineEntry>('PATCH', `/v1/machines/${machineId}/ssh`, {
      hostKey: presented,
      createFolder: true,
    });
    expect(made.status).toBe(200);
    expect(made.body.ssh).toMatchObject({ state: 'reachable', folder, presentedFingerprint: null });
    expect(made.body.ssh?.hostKey.fingerprint).not.toBe(pinned);
    expect((await stat(folder)).isDirectory()).toBe(true);
    const ran = await api<RunMachineCommandResult>('POST', `/v1/machines/${machineId}/commands`, {
      command: 'pwd',
      job: 'tool',
      root: folder,
    });
    expect(ran.body).toMatchObject({ ran: true, exitCode: 0, output: `${folder}\n` });
  });

  it('replaces the sign-in key: a failed test keeps the old one; installed, switched, the old line removed', async () => {
    const entry = async () =>
      (await api<MachinesData>('GET', '/v1/machines')).body.machines.find((machine) => machine.id === machineId);
    const run = (command: string) =>
      api<RunMachineCommandResult>('POST', `/v1/machines/${machineId}/commands`, { command, job: 'shell' });
    // The sessions' HOME is the throwaway one, or nothing below runs (the person's own authorized_keys is never touched).
    expect(sshd.home).not.toBeNull();
    expect((await run('printf %s "$HOME"')).body.output).toBe(sshd.home);
    const oldBlob = sshd.clientPublic.split(' ')[1] ?? 'missing';
    const made = await api<SshMachineKey>('POST', '/v1/machines/ssh/keys');
    expect(made.status).toBe(200);
    const newBlob = made.body.publicKey.split(' ')[1] ?? 'missing';
    const credential = { kind: 'generated', keyId: made.body.keyId };

    // Not in authorized_keys yet: the test fails naming the problem, the switch is refused, the old key stays.
    const early = await api<SshMachineTestResult>('POST', `/v1/machines/${machineId}/ssh/credential-test`, {
      credential,
    });
    expect(early.status).toBe(200);
    expect(early.body).toMatchObject({ ok: false, problem: 'auth_failed' });
    const refused = await api<{ error: { code: string } }>('PATCH', `/v1/machines/${machineId}/ssh`, { credential });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('ssh_auth_failed');
    expect((await entry())?.ssh).toMatchObject({ auth: 'key', publicKey: null, replacedKey: null });
    expect((await run('echo old')).body).toMatchObject({ ran: true, output: 'old\n' });

    // Added over the current (old) key's connection, once: a second add finds it there.
    const installed = await api<InstallSshMachineKeyResult>('POST', `/v1/machines/${machineId}/ssh/authorized-keys`, {
      credential,
    });
    expect(installed.status).toBe(200);
    expect(installed.body.added).toBe(true);
    expect(installed.body.publicKey.split(' ')[1]).toBe(newBlob);
    const again = await api<InstallSshMachineKeyResult>('POST', `/v1/machines/${machineId}/ssh/authorized-keys`, {
      credential,
    });
    expect(again.body.added).toBe(false);
    const both = await sshd.authorizedKeys();
    expect(both.split('\n').filter((line) => line.includes(newBlob))).toHaveLength(1);
    expect(both).toContain(oldBlob);

    // Now it passes; the switch saves it, and the old key waits to be removed or kept.
    const passed = await api<SshMachineTestResult>('POST', `/v1/machines/${machineId}/ssh/credential-test`, {
      credential,
    });
    expect(passed.body).toMatchObject({ ok: true, user: sshd.user, folder });
    const switched = await api<MachineEntry>('PATCH', `/v1/machines/${machineId}/ssh`, { credential });
    expect(switched.status).toBe(200);
    expect(switched.body.ssh).toMatchObject({ auth: 'generated', publicKey: made.body.publicKey, state: 'reachable' });
    expect(switched.body.ssh?.replacedKey?.line).toBe(`ssh-ed25519 ${oldBlob}`);

    // Removed over the NEW key's connection: the old key's line is gone, the new one stays.
    const removed = await api<SettleSshMachineReplacedKeyResult>('POST', `/v1/machines/${machineId}/ssh/replaced-key`, {
      action: 'remove',
    });
    expect(removed.status).toBe(200);
    expect(removed.body.removed).toBe(1);
    expect(removed.body.machine.ssh?.replacedKey).toBeNull();
    const after = await sshd.authorizedKeys();
    expect(after).not.toContain(oldBlob);
    expect(after.split('\n').filter((line) => line.includes(newBlob))).toHaveLength(1);
    // Nothing waits any more.
    expect((await api('POST', `/v1/machines/${machineId}/ssh/replaced-key`, { action: 'remove' })).status).toBe(400);

    // The new key signs in (a command runs); the old key is refused now.
    expect((await run('echo new')).body).toMatchObject({ ran: true, exitCode: 0, output: 'new\n' });
    const pinned = (await entry())?.ssh?.hostKey.line ?? '';
    const oldNow = await api<SshMachineTestResult>('POST', '/v1/machines/ssh/test', {
      ...draft,
      hostKey: pinned,
      credential: { kind: 'key', privateKey: sshd.clientKey },
    });
    expect(oldNow.body).toMatchObject({ ok: false, problem: 'auth_failed' });

    // Each step is in the machine's events, and none of them holds a private key.
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const events = db
        .prepare(
          "select action, details from machine_events where machine_id = ? and action like 'machine.ssh.%' order by id",
        )
        .all(machineId) as { action: string; details: string }[];
      expect(events.map((event) => event.action)).toEqual(
        expect.arrayContaining([
          'machine.ssh.key.tested',
          'machine.ssh.key.installed',
          'machine.ssh.credential',
          'machine.ssh.key.removed',
        ]),
      );
      const marker = sshd.clientKey.split('\n')[1] ?? 'unused';
      expect(JSON.stringify(events)).not.toContain(marker);
      const switchedEvent = events.find((event) => event.action === 'machine.ssh.credential');
      expect(JSON.parse(switchedEvent?.details ?? '{}')).toMatchObject({ auth: 'generated' });
    } finally {
      db.close();
    }
  });

  it('revoke takes it out of the list, and nothing runs on it again', async () => {
    expect((await api('DELETE', `/v1/machines/${machineId}`)).status).toBe(200);
    const list = await api<MachinesData>('GET', '/v1/machines');
    expect(list.body.machines.some((machine) => machine.id === machineId)).toBe(false);
    const after = await api('POST', `/v1/machines/${machineId}/commands`, {
      command: 'true',
      job: 'tool',
      root: folder,
    });
    expect(after.status).not.toBe(200);
  });
});
