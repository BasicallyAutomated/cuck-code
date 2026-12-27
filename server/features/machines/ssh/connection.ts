/**
 * One SSH connection to an SSH machine (docs/architecture/ssh-machines.md § Transport), over the `ssh2` library: the
 * engine is the SSH client, so nothing is installed on the machine and no `ssh` binary is needed here.
 *
 *  - The host key is PINNED: `hostVerifier` compares the presented key byte for byte with the stored one, and the
 *    host-key algorithms offered are only the pinned key's (an RSA key only through SHA-2). A different key fails the
 *    connection before any credential is sent (`host_key_changed`, with the presented fingerprint), every time,
 *    until a person re-pins it.
 *  - The private key lives in memory only, for the connection; it is never written anywhere.
 *  - Many channels share the one connection (sshd's MaxSessions is 10 by default): at most 8 at once, the rest queued.
 *  - Keepalives every 15 s, two missed and the connection is dead: every channel on it closes, and its calls fail.
 */
import { Client, type ClientChannel, type ConnectConfig, type ServerHostKeyAlgorithm, type SFTPWrapper } from 'ssh2';
import {
  hostKeyAlgorithms,
  hostKeyOfBlob,
  type PinnedHostKey,
} from '../../../../packages/tool-host/src/ssh/host-key.ts';

export const MAX_CHANNELS = 8;
const KEEPALIVE_MS = 15_000;
const KEEPALIVE_MISSES = 2;
const READY_TIMEOUT_MS = 15_000;

/** How the machine is signed in to: an OpenSSH private key (pasted, generated here, or a project secret's value). */
export interface SshAuth {
  readonly privateKey: string;
  readonly passphrase?: string;
}

export interface SshEndpoint {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly hostKey: PinnedHostKey;
  readonly auth: SshAuth;
}

/** Why a connection could not be made, in the words the machine's state uses. */
export type SshConnectProblem = 'host_key_changed' | 'auth_failed' | 'credential_refused' | 'unreachable' | 'timeout';

export class SshConnectFailure extends Error {
  override readonly name = 'SshConnectFailure';
  readonly problem: SshConnectProblem;
  /** The fingerprint the machine presented, when its key was not the pinned one. */
  readonly presented: string | null;
  constructor(problem: SshConnectProblem, message: string, presented: string | null = null) {
    super(message);
    this.problem = problem;
    this.presented = presented;
  }
}

/** A counting gate: at most `size` holders, the rest wait in order. */
class Slots {
  readonly #size: number;
  #used = 0;
  readonly #waiting: (() => void)[] = [];
  constructor(size: number) {
    this.#size = size;
  }
  async take(): Promise<() => void> {
    if (this.#used >= this.#size) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    else this.#used += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.#waiting.shift();
      if (next === undefined) this.#used -= 1;
      else next();
    };
  }
}

/** What an error from ssh2 means (the host-key refusal is recorded by the verifier itself). */
function problemOf(error: Error & { readonly level?: string; readonly code?: string }): SshConnectProblem {
  if (error.level === 'client-authentication') return 'auth_failed';
  if (error.level === 'client-timeout') return 'timeout';
  if (/privateKey|parse|passphrase|Encrypted/i.test(error.message)) return 'credential_refused';
  return 'unreachable';
}

const MESSAGE: Readonly<Record<SshConnectProblem, string>> = {
  host_key_changed: 'The machine presented a different host key than the one pinned: it was not trusted.',
  auth_failed: 'The machine refused the key (is its public half in authorized_keys?).',
  credential_refused: 'The private key could not be read (is it an OpenSSH key, and its passphrase right?).',
  unreachable: 'The machine could not be reached.',
  timeout: 'The machine did not answer in time.',
};

/** The ssh2 settings for a pinned connection; `onPresented` hears the key the server offered. */
export function pinnedConfig(
  endpoint: Omit<SshEndpoint, 'auth'> & { readonly auth: SshAuth | null },
  onPresented: (key: PinnedHostKey | null, matches: boolean) => void,
): ConnectConfig {
  const pinned = Buffer.from(endpoint.hostKey.blob, 'base64');
  const algorithms = hostKeyAlgorithms(endpoint.hostKey.type);
  if (algorithms.length === 0) throw new RangeError('not a host key type we pin');
  return {
    host: endpoint.host,
    port: endpoint.port,
    username: endpoint.username,
    ...(endpoint.auth === null
      ? {}
      : {
          privateKey: endpoint.auth.privateKey,
          ...(endpoint.auth.passphrase === undefined || endpoint.auth.passphrase === ''
            ? {}
            : { passphrase: endpoint.auth.passphrase }),
        }),
    // Only the pinned key's own type: a server cannot downgrade us to another key it holds.
    algorithms: { serverHostKey: algorithms as ServerHostKeyAlgorithm[] },
    hostVerifier: (key: Buffer) => {
      const matches = key.equals(pinned);
      onPresented(hostKeyOfBlob(key), matches);
      return matches;
    },
    // Never the engine's own agent or keys: only the credential given.
    authHandler: endpoint.auth === null ? ['none'] : ['publickey'],
    readyTimeout: READY_TIMEOUT_MS,
    keepaliveInterval: KEEPALIVE_MS,
    keepaliveCountMax: KEEPALIVE_MISSES,
  };
}

export class SshConnection {
  readonly #client: Client;
  readonly #slots = new Slots(MAX_CHANNELS);
  #sftp: Promise<SFTPWrapper> | null = null;
  #open = true;
  readonly #onClose = new Set<() => void>();

  private constructor(client: Client) {
    this.#client = client;
    // Small SFTP requests one after another (a walk's lstat per path part): without this, Nagle and delayed acks
    // make each one wait ~40 ms.
    client.setNoDelay(true);
    const closed = () => {
      if (!this.#open) return;
      this.#open = false;
      for (const listener of this.#onClose) listener();
    };
    client.on('close', closed);
    client.on('end', closed);
    client.on('error', closed);
  }

  /** Connects and signs in, the host key checked against the pin before anything else is sent. */
  static connect(endpoint: SshEndpoint): Promise<SshConnection> {
    return new Promise((resolve, reject) => {
      const client = new Client();
      let presented: PinnedHostKey | null = null;
      let mismatch = false;
      let settled = false;
      const fail = (failure: SshConnectFailure) => {
        if (settled) return;
        settled = true;
        client.end();
        reject(failure);
      };
      client.once('ready', () => {
        if (settled) return;
        settled = true;
        resolve(new SshConnection(client));
      });
      client.on('error', (error: Error) => {
        if (mismatch) {
          fail(new SshConnectFailure('host_key_changed', MESSAGE.host_key_changed, presented?.fingerprint ?? null));
          return;
        }
        const problem = problemOf(error);
        fail(new SshConnectFailure(problem, MESSAGE[problem]));
      });
      client.once('close', () => {
        if (mismatch)
          fail(new SshConnectFailure('host_key_changed', MESSAGE.host_key_changed, presented?.fingerprint ?? null));
        else fail(new SshConnectFailure('unreachable', MESSAGE.unreachable));
      });
      let config: ConnectConfig;
      try {
        config = pinnedConfig(endpoint, (key, matches) => {
          presented = key;
          mismatch = !matches;
        });
      } catch {
        fail(new SshConnectFailure('host_key_changed', 'The pinned host key is not one we can check.'));
        return;
      }
      try {
        client.connect(config);
      } catch (error) {
        const problem = error instanceof Error ? problemOf(error) : 'unreachable';
        fail(new SshConnectFailure(problem, MESSAGE[problem]));
      }
    });
  }

  get connected(): boolean {
    return this.#open;
  }

  /** Hears the connection go away (closed here, or dropped). */
  onClose(listener: () => void): () => void {
    this.#onClose.add(listener);
    if (!this.#open) listener();
    return () => this.#onClose.delete(listener);
  }

  /** Opens an exec channel (one of the 8), released when the channel closes. */
  async exec(
    command: string,
    options: { readonly pty?: { readonly cols: number; readonly rows: number } } = {},
  ): Promise<ClientChannel> {
    if (!this.#open) throw new Error('the SSH connection is closed');
    const release = await this.#slots.take();
    try {
      const channel = await new Promise<ClientChannel>((resolve, reject) => {
        const settings =
          options.pty === undefined
            ? {}
            : { pty: { cols: options.pty.cols, rows: options.pty.rows, term: 'xterm-256color' } };
        this.#client.exec(command, settings, (error, stream) => {
          if (error !== undefined) reject(error);
          else resolve(stream);
        });
      });
      channel.once('close', release);
      return channel;
    } catch (error) {
      release();
      throw error;
    }
  }

  /** Runs one short command to its end (a kill, a probe): its output, capped, and its exit code. */
  async run(
    command: string,
    stdin = '',
    capBytes = 256 * 1024,
  ): Promise<{ readonly stdout: string; readonly stderr: string; readonly code: number | null }> {
    const channel = await this.exec(command);
    return new Promise((resolve) => {
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let outBytes = 0;
      let errBytes = 0;
      let code: number | null = null;
      channel.on('data', (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes <= capBytes) out.push(chunk);
      });
      channel.stderr.on('data', (chunk: Buffer) => {
        errBytes += chunk.length;
        if (errBytes <= capBytes) err.push(chunk);
      });
      channel.on('exit', (exitCode: number | null) => {
        code = typeof exitCode === 'number' ? exitCode : null;
      });
      channel.on('close', () => {
        resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), code });
      });
      channel.end(stdin);
    });
  }

  /** The connection's one SFTP session (opened on first use). */
  sftp(): Promise<SFTPWrapper> {
    this.#sftp ??= new Promise<SFTPWrapper>((resolve, reject) => {
      this.#client.sftp((error, sftp) => {
        if (error !== undefined) reject(error);
        else resolve(sftp);
      });
    }).catch((error: unknown) => {
      this.#sftp = null;
      throw error instanceof Error ? error : new Error(String(error));
    });
    return this.#sftp;
  }

  close(): void {
    this.#client.end();
  }
}
