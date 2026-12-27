/**
 * The SSH machines' transport and host against a REAL OpenSSH server (./testing/sshd.ts: unprivileged, throwaway
 * keys), with the "machine" a temp folder on this computer:
 *
 *  - pinning: the pinned key connects (the control); a machine whose key changed is refused before any credential is
 *    used (a wrong credential still answers host_key_changed), with the fingerprint it presented; a key it does not
 *    accept is auth_failed; the scan reads the key without signing in; only the pinned key's type is offered;
 *  - confinement: `..`, an absolute path elsewhere, a symlink out, writing through a dangling link out and a command's
 *    folder outside are all `outside_root`, and the file outside stays as it was; the control reads it over the same
 *    SFTP session without the confinement, so the refusal is ours, not the server's;
 *  - the tool calls: files over SFTP (read, write with folders, edit, list, move, delete), commands with their env,
 *    stdin and exit code, git (status, commit), checkpoints (hidden refs in the machine's repository), tests;
 *  - a timeout kills the whole remote tree (a background child included);
 *  - a delivered secret never shows on any remote command line (/proc/<pid>/cmdline) and is scrubbed from results.
 */
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
import { parseHostKey } from '../../../../packages/tool-host/src/ssh/host-key.ts';
import type { ToolResult } from '../../../../packages/tool-host/src/protocol/tools.ts';
import { Secret, SecretRegistry, secretMarker } from '../../../core/secrets/index.ts';
import { workerSecretsToolHost } from '../../project-secrets/worker-boundary.ts';
import { pinnedConfig, SshConnectFailure, SshConnection, type SshEndpoint } from './connection.ts';
import { createSshToolHost, type SshToolHost } from './host.ts';
import { scanHostKeys } from './scan.ts';
import { sshdAvailable, startTestSshd, type TestSshd } from './testing/sshd.ts';

const READY = sshdAvailable() && process.platform !== 'win32';

let sshd: TestSshd;
let base: string;
let root: string;
let outside: string;
let connection: SshConnection;
let endpoint: SshEndpoint;
let host: SshToolHost;
let calls = 0;

const call = (tool: string, input: unknown, timeoutMs?: number): Promise<ToolResult> => {
  calls += 1;
  return host.call({ id: `t${String(calls)}`, tool, input, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
};
const errorOf = (result: ToolResult): string | null => (result.ok ? null : result.error.code);
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a tool's output type is the caller's to assert
const output = <T>(result: ToolResult): T => {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.output as T;
};
const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

beforeAll(async () => {
  if (!READY) return;
  sshd = await startTestSshd();
  base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-ssh-machine-')));
  root = path.join(base, 'projects');
  outside = path.join(base, 'outside');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(outside, 'secret.txt'), 'outside the folder\n');
  await writeFile(path.join(root, 'README.md'), '# hello\n');
  await writeFile(path.join(root, 'src', 'a.txt'), 'one\ntwo\n');
  await symlink(path.join(outside, 'secret.txt'), path.join(root, 'out-link'));
  await symlink(path.join(outside, 'not-yet.txt'), path.join(root, 'dangling'));
  await symlink('src', path.join(root, 'inside-link'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('config', 'commit.gpgsign', 'false');
  git('add', '-A');
  git('commit', '-q', '-m', 'Initial commit');
  const hostKey = parseHostKey(await sshd.hostKeyLine());
  if (hostKey === null) throw new Error('the test sshd has no host key');
  endpoint = { host: '127.0.0.1', port: sshd.port, username: sshd.user, hostKey, auth: { privateKey: sshd.clientKey } };
  connection = await SshConnection.connect(endpoint);
  host = await createSshToolHost({
    connection: () => Promise.resolve(connection),
    root,
    platform: 'linux',
    permissions: { mode: 'bypass', allowBypass: true },
    checkpoints: { sessionId: 'ssh-test' },
    testCommand: 'node --test --test-reporter=tap',
  });
}, 60_000);

afterAll(async () => {
  if (!READY) return;
  await host.dispose();
  connection.close();
  await sshd.stop();
  await rm(base, { recursive: true, force: true });
});

describe.skipIf(!READY)('SSH machines: the pinned host key', () => {
  it('offers only the pinned key’s own algorithms', () => {
    const config = pinnedConfig({ ...endpoint, auth: null }, () => undefined);
    expect(config.algorithms?.serverHostKey).toEqual(['ssh-ed25519']);
    expect(config.authHandler).toEqual(['none']);
    const rsa = parseHostKey(
      `ssh-rsa ${Buffer.concat([Buffer.from([0, 0, 0, 7]), Buffer.from('ssh-rsa'), Buffer.alloc(8)]).toString('base64')}`,
    );
    if (rsa !== null)
      expect(
        pinnedConfig({ ...endpoint, hostKey: rsa, auth: null }, () => undefined).algorithms?.serverHostKey,
      ).toEqual(['rsa-sha2-512', 'rsa-sha2-256']);
  });

  it('the scan reads the key the machine presents, without signing in', async () => {
    const keys = await scanHostKeys('127.0.0.1', sshd.port);
    expect(keys.map((key) => key.fingerprint)).toContain(endpoint.hostKey.fingerprint);
  });

  it('a key it does not accept is auth_failed (and the pinned key is still checked first)', async () => {
    const failure = await SshConnection.connect({ ...endpoint, auth: { privateKey: sshd.strangerKey } }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(SshConnectFailure);
    expect((failure as SshConnectFailure).problem).toBe('auth_failed');
  });

  it('a machine whose host key changed is refused before the credential is used, with what it presented', async () => {
    const other = await startTestSshd();
    try {
      const presented = parseHostKey(await other.hostKeyLine());
      // The pinned key (this test's machine) against a server holding another: refused at the key, even with a
      // credential that server would accept and one it would not.
      for (const privateKey of [other.clientKey, other.strangerKey]) {
        const failure = await SshConnection.connect({ ...endpoint, port: other.port, auth: { privateKey } }).catch(
          (error: unknown) => error,
        );
        expect(failure).toBeInstanceOf(SshConnectFailure);
        expect((failure as SshConnectFailure).problem).toBe('host_key_changed');
        expect((failure as SshConnectFailure).presented).toBe(presented?.fingerprint);
      }
      // The control: pinned to ITS key, the same credential connects.
      if (presented === null) throw new Error('no key');
      const fine = await SshConnection.connect({
        ...endpoint,
        port: other.port,
        hostKey: presented,
        auth: { privateKey: other.clientKey },
      });
      expect(fine.connected).toBe(true);
      fine.close();
    } finally {
      await other.stop();
    }
  });
});

describe.skipIf(!READY)('SSH machines: confinement to the folder', () => {
  it('refuses .., an absolute path elsewhere, a symlink out and a dangling link out', async () => {
    expect(errorOf(await call('fs.read', { path: '../outside/secret.txt' }))).toBe('outside_root');
    expect(errorOf(await call('fs.read', { path: path.join(outside, 'secret.txt') }))).toBe('outside_root');
    expect(errorOf(await call('fs.read', { path: 'out-link' }))).toBe('outside_root');
    expect(errorOf(await call('fs.write', { path: 'dangling', content: 'pwned' }))).toBe('outside_root');
    expect(errorOf(await call('fs.write', { path: 'out-link', content: 'pwned' }))).toBe('outside_root');
    expect(await readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('outside the folder\n');
    expect(await readdir(outside)).toEqual(['secret.txt']);
    expect(errorOf(await call('cmd.run', { command: 'pwd', cwd: '..' }))).toBe('outside_root');
    const listing = output<{ entries: { name: string; outsideRoot?: boolean }[] }>(
      await call('fs.list', { path: '.' }),
    );
    expect(listing.entries.find((entry) => entry.name === 'out-link')?.outsideRoot).toBe(true);
  });

  it('control: the same SFTP session reads that file when nothing confines it', async () => {
    const sftp = await connection.sftp();
    const data = await new Promise<Buffer>((resolve, reject) => {
      sftp.readFile(path.join(outside, 'secret.txt'), (error, buffer) => {
        if (error) reject(error);
        else resolve(buffer);
      });
    });
    expect(data.toString()).toBe('outside the folder\n');
  });

  it('a link that stays inside is followed', async () => {
    expect(output<{ content: string }>(await call('fs.read', { path: 'inside-link/a.txt' })).content).toBe(
      'one\ntwo\n',
    );
  });
});

describe.skipIf(!READY)('SSH machines: the tool calls over SSH', () => {
  it('files over SFTP', async () => {
    output(await call('fs.write', { path: 'deep/er/new.txt', content: 'fresh\n', createDirs: true }));
    expect(await readFile(path.join(root, 'deep/er/new.txt'), 'utf8')).toBe('fresh\n');
    const read = output<{ content: string; etag: string }>(await call('fs.read', { path: 'src/a.txt' }));
    expect(read.content).toBe('one\ntwo\n');
    output(
      await call('fs.edit', { path: 'src/a.txt', edits: [{ oldText: 'two', newText: 'zwei' }], baseEtag: read.etag }),
    );
    expect(await readFile(path.join(root, 'src/a.txt'), 'utf8')).toBe('one\nzwei\n');
    output(await call('fs.move', { from: 'deep/er/new.txt', to: 'moved.txt' }));
    expect(await readFile(path.join(root, 'moved.txt'), 'utf8')).toBe('fresh\n');
    output(await call('fs.delete', { path: 'deep', recursive: true }));
    await expect(readdir(path.join(root, 'deep'))).rejects.toThrow();
  });

  it('commands with their env, stdin, folder and exit code', async () => {
    const run = output<{ stdout: string; stderr: string; exitCode: number }>(
      await call('cmd.run', {
        command: 'printf "%s|" "$COLOR" "$(pwd)"; cat; echo warn >&2; exit 4',
        env: { COLOR: 'blue' },
        cwd: 'src',
        stdin: 'in',
      }),
    );
    expect(run.stdout).toBe(`blue|${path.join(root, 'src')}|in`);
    expect(run.stderr).toBe('warn\n');
    expect(run.exitCode).toBe(4);
  });

  it('git and checkpoints in the machine’s repository', async () => {
    const status = output<{ files: { path: string }[] }>(await call('git.status', {}));
    expect(status.files.map((file) => file.path)).toEqual(expect.arrayContaining(['moved.txt', 'src/a.txt']));
    output(await call('git.commit', { message: 'From the SSH host' }));
    expect(git('log', '-1', '--format=%s').stdout.trim()).toBe('From the SSH host');
    const checkpoint = output<{ checkpointId: string }>(await call('checkpoint.create', { label: 'before' }));
    expect(checkpoint.checkpointId).toBe('ssh-test/1');
    expect(git('for-each-ref', '--format=%(refname)', 'refs/cuck/checkpoints').stdout.trim()).toBe(
      'refs/cuck/checkpoints/ssh-test/1',
    );
  });

  it('tests: the command’s TAP read into results', async () => {
    await writeFile(
      path.join(root, 'math.test.mjs'),
      "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('adds', () => { assert.equal(1 + 1, 2); });\n",
    );
    const result = output<{ format: string; summary: { passed: number } }>(
      await call('test.run', { command: 'node --test --test-reporter=tap math.test.mjs' }, 60_000),
    );
    expect(result.format).toBe('tap');
    expect(result.summary.passed).toBe(1);
  });

  it('a timeout kills the whole remote tree', async () => {
    const marker = `cc-ssh-tree-${String(process.pid)}-${String(Date.now())}`;
    const started = Date.now();
    const result = output<{ termination: string }>(
      await call('cmd.run', { command: `sh -c 'sleep 30; : ${marker}' & sleep 30; : ${marker}`, timeoutMs: 500 }),
    );
    expect(result.termination).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(10_000);
    await expect.poll(() => spawnSync('pgrep', ['-f', marker]).status, { timeout: 8_000 }).toBe(1);
  });
});

describe.skipIf(!READY)('SSH machines: project secrets', () => {
  it('a secret reaches the command by name, never on a command line, and is scrubbed from the result', async () => {
    const value = `s3cr3t-${String(Date.now())}-value`;
    const source = {
      names: () => Promise.resolve(['API_TOKEN']),
      resolve: () => Promise.resolve(new Map([['API_TOKEN', new Secret(value)]])),
      redactor: () => {
        const registry = new SecretRegistry();
        registry.add(value, secretMarker('API_TOKEN'));
        return Promise.resolve(registry);
      },
    };
    const port = workerSecretsToolHost(inProcessToolHost(host), source);
    // While it runs: every command line on this computer (the "machine") is read for the value.
    const running = port.call(
      { tool: 'cmd.run', input: { command: 'sleep 1; printf "%s" "$API_TOKEN"' } },
      { signal: new AbortController().signal },
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    let seen = 0;
    for (const pid of await readdir('/proc')) {
      if (!/^\d+$/.test(pid)) continue;
      const cmdline = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '');
      if (cmdline.includes(value)) seen += 1;
    }
    expect(seen).toBe(0);
    const result = await running;
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain(value);
    expect(JSON.stringify(result)).toContain('[secret:API_TOKEN]');
  });
});
