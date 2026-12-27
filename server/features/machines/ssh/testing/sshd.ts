/**
 * A real OpenSSH server for the SSH machines' proofs, run unprivileged: `sshd -D -f <config>` on 127.0.0.1 and a free
 * port, as the user running the tests, with a host key and a client key made for it in a temp folder (throwaway keys
 * only: never the person's own keys, never their known_hosts). `rekey()` restarts it with a NEW host key on the same
 * port (a machine whose key changed). Skipped where no sshd or ssh-keygen is installed (`sshdAvailable`).
 *
 * `ownHome`: the sessions get a throwaway HOME of their own (`SetEnv HOME=…`), whose ~/.ssh/authorized_keys is the
 * file the server reads, so a proof that edits authorized_keys (Replace key) never touches the person's own.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, connect } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const SSHD = ['/usr/sbin/sshd', '/usr/bin/sshd', '/usr/local/sbin/sshd'].find((file) => existsSync(file)) ?? null;

export const sshdAvailable = (): boolean =>
  SSHD !== null && spawnSync('ssh-keygen', ['-?'], { stdio: 'ignore' }).error === undefined;

export interface TestSshd {
  readonly port: number;
  readonly user: string;
  /** The server's public host key line (`ssh-ed25519 AAAA…`). */
  hostKeyLine(): Promise<string>;
  /** The client's OpenSSH private key (authorized on the server). */
  readonly clientKey: string;
  /** Another key the server does NOT accept. */
  readonly strangerKey: string;
  /** The client key's public line (`ssh-ed25519 AAAA… cc-test-client`). */
  readonly clientPublic: string;
  /** `ownHome`: the sessions' HOME (null: the user's own). */
  readonly home: string | null;
  /** The authorized_keys file the server reads, as it is now. */
  authorizedKeys(): Promise<string>;
  /** Restarts the server with a fresh host key on the same port. */
  rekey(): Promise<void>;
  stop(): Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

function keygen(file: string, comment: string): void {
  const made = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', comment, '-f', file]);
  if (made.status !== 0) throw new Error(`ssh-keygen failed: ${made.stderr.toString()}`);
}

async function listening(port: number, deadline: number): Promise<void> {
  while (Date.now() < deadline) {
    const up = await new Promise<boolean>((resolve) => {
      const socket = connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => {
        resolve(false);
      });
    });
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('sshd did not start listening');
}

export async function startTestSshd(options: { readonly ownHome?: boolean } = {}): Promise<TestSshd> {
  if (SSHD === null) throw new Error('no sshd on this machine');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-sshd-'));
  const port = await freePort();
  keygen(path.join(dir, 'client'), 'cc-test-client');
  keygen(path.join(dir, 'stranger'), 'cc-test-stranger');
  const home = options.ownHome === true ? path.join(dir, 'home') : null;
  if (home !== null) await mkdir(path.join(home, '.ssh'), { recursive: true, mode: 0o700 });
  const authorizedKeys = home === null ? path.join(dir, 'authorized_keys') : path.join(home, '.ssh', 'authorized_keys');
  await writeFile(authorizedKeys, await readFile(path.join(dir, 'client.pub')), { mode: 0o600 });
  let generation = 0;
  let child: ChildProcess | null = null;
  const start = async () => {
    generation += 1;
    const hostKey = path.join(dir, `host${String(generation)}`);
    keygen(hostKey, 'cc-test-host');
    const config = [
      `Port ${String(port)}`,
      'ListenAddress 127.0.0.1',
      `HostKey ${hostKey}`,
      `AuthorizedKeysFile ${authorizedKeys}`,
      ...(home === null ? [] : [`SetEnv HOME=${home}`]),
      `PidFile ${path.join(dir, 'sshd.pid')}`,
      'StrictModes no',
      'PasswordAuthentication no',
      'KbdInteractiveAuthentication no',
      'Subsystem sftp internal-sftp',
      'MaxSessions 10',
      'LogLevel ERROR',
    ].join('\n');
    await writeFile(path.join(dir, 'sshd_config'), `${config}\n`);
    child = spawn(SSHD, ['-D', '-e', '-f', path.join(dir, 'sshd_config')], { stdio: ['ignore', 'ignore', 'pipe'] });
    await listening(port, Date.now() + 10_000);
  };
  const stop = async () => {
    const running = child;
    child = null;
    if (running?.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      running.once('exit', () => {
        resolve();
      });
      running.kill('SIGTERM');
    });
  };
  await start();
  return {
    port,
    user: os.userInfo().username,
    hostKeyLine: async () => (await readFile(path.join(dir, `host${String(generation)}.pub`), 'utf8')).trim(),
    clientKey: await readFile(path.join(dir, 'client'), 'utf8'),
    strangerKey: await readFile(path.join(dir, 'stranger'), 'utf8'),
    clientPublic: (await readFile(path.join(dir, 'client.pub'), 'utf8')).trim(),
    home,
    authorizedKeys: () => readFile(authorizedKeys, 'utf8'),
    async rekey() {
      await stop();
      await start();
    },
    async stop() {
      await stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
