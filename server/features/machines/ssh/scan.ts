/**
 * Reading an SSH machine's host keys for a person to confirm, and probing a machine before it is saved or when it is
 * tested again (docs/architecture/ssh-machines.md § Adding one). Nothing is trusted on first use: the scan connects
 * once per key type, records the key the server presents and REFUSES it (no credential is ever sent on a scan), so
 * the person picks the fingerprint they recognise and that key is what gets pinned.
 */
import { Client, type ServerHostKeyAlgorithm } from 'ssh2';
import {
  HOST_KEY_TYPES,
  hostKeyAlgorithms,
  hostKeyOfBlob,
  shellQuote,
  type PinnedHostKey,
} from '../../../../packages/tool-host/src/ssh/host-key.ts';
import { SshConnectFailure, SshConnection, type SshEndpoint } from './connection.ts';

const SCAN_TIMEOUT_MS = 10_000;

/** One key type's key, as the server presents it (null: it has none of that type, or did not answer). */
function scanOne(host: string, port: number, type: string): Promise<PinnedHostKey | null> {
  return new Promise((resolve) => {
    const client = new Client();
    let found: PinnedHostKey | null = null;
    const done = () => {
      client.end();
      resolve(found);
    };
    client.on('error', done);
    client.on('close', done);
    client.on('ready', done);
    try {
      client.connect({
        host,
        port,
        username: 'cc-host-key-scan',
        readyTimeout: SCAN_TIMEOUT_MS,
        algorithms: {
          serverHostKey: hostKeyAlgorithms(type) as ServerHostKeyAlgorithm[],
        },
        hostVerifier: (key: Buffer) => {
          found = hostKeyOfBlob(key);
          // Refused: a scan never goes on to sign in.
          return false;
        },
        authHandler: ['none'],
      });
    } catch {
      done();
    }
  });
}

/** The machine's host keys, one per type it has (ed25519 first). */
export async function scanHostKeys(host: string, port: number): Promise<readonly PinnedHostKey[]> {
  const keys = await Promise.all(Object.keys(HOST_KEY_TYPES).map((type) => scanOne(host, port, type)));
  const unique: PinnedHostKey[] = [];
  for (const key of keys) if (key !== null && !unique.some((seen) => seen.blob === key.blob)) unique.push(key);
  return unique;
}

/** Why a probe failed, beyond a connection that could not be made. */
export type ProbeProblem = SshConnectFailure['problem'] | 'no_sftp' | 'not_posix' | 'no_folder';

export interface ProbeResult {
  readonly ok: boolean;
  readonly problem: ProbeProblem | null;
  /** The fingerprint presented when it was not the pinned one. */
  readonly presented: string | null;
  /** `whoami`, `uname -sm`, `git --version` as the machine answered (null where it did not). */
  readonly whoami: string | null;
  readonly system: string | null;
  readonly git: string | null;
  /** The folder's real path there (null when it is not a folder). */
  readonly folder: string | null;
  /** `uname -s`, lowercase (`linux`, `darwin`), the tool host's platform. */
  readonly platform: string | null;
  readonly arch: string | null;
}

const PROBE = (folder: string) =>
  [
    'printf "w:%s\\n" "$(whoami 2>/dev/null)"',
    'printf "s:%s\\n" "$(uname -s 2>/dev/null)"',
    'printf "m:%s\\n" "$(uname -m 2>/dev/null)"',
    'printf "g:%s\\n" "$(git --version 2>/dev/null)"',
    `if [ -d ${shellQuote(folder)} ]; then printf "f:%s\\n" "$(cd -- ${shellQuote(folder)} && pwd -P)"; else echo "f:"; fi`,
  ].join('; ');

const failed = (problem: ProbeProblem, presented: string | null = null): ProbeResult => ({
  ok: false,
  problem,
  presented,
  whoami: null,
  system: null,
  git: null,
  folder: null,
  platform: null,
  arch: null,
});

/**
 * Signs in, asks who and what the machine is, checks SFTP and the folder. The connection is closed after.
 * `createFolder`: the folder is made first (`mkdir -p`, as the machine's account, on the same connection), for a person
 * who asked for it (a rebuilt machine has lost it); one that could not be made is still `no_folder`.
 */
export async function probe(
  endpoint: SshEndpoint,
  folder: string,
  options: { readonly createFolder?: boolean } = {},
): Promise<ProbeResult> {
  let connection: SshConnection;
  try {
    connection = await SshConnection.connect(endpoint);
  } catch (error) {
    if (error instanceof SshConnectFailure) return failed(error.problem, error.presented);
    return failed('unreachable');
  }
  try {
    if (options.createFolder === true)
      await connection.run(`/bin/sh -c ${shellQuote(`mkdir -p -- ${shellQuote(folder)}`)}`).catch(() => null);
    return await probeOn(connection, folder);
  } finally {
    connection.close();
  }
}

/** The probe on an open connection. */
export async function probeOn(connection: SshConnection, folder: string): Promise<ProbeResult> {
  let answer: Awaited<ReturnType<SshConnection['run']>>;
  try {
    answer = await connection.run(`/bin/sh -c ${shellQuote(PROBE(folder))}`);
  } catch (error) {
    // The command never ran (the channel could not open, the connection dropped): the machine's shell is not the cause.
    return failed(/time(d)? ?out/i.test(error instanceof Error ? error.message : '') ? 'timeout' : 'unreachable');
  }
  // No exit code: the channel closed before the shell answered (the machine or its sshd went away mid-probe).
  if (answer.code === null) return failed('unreachable');
  if (answer.code !== 0) return failed('not_posix');
  const stdout = answer.stdout;
  const field = (name: string): string | null => {
    const line = stdout.split('\n').find((entry) => entry.startsWith(`${name}:`));
    const value = line?.slice(name.length + 1).trim() ?? '';
    return value === '' ? null : value.slice(0, 200);
  };
  const kernel = field('s');
  const machine = field('m');
  const base = {
    presented: null,
    whoami: field('w'),
    system: kernel === null ? null : [kernel, machine].filter((part) => part !== null).join(' '),
    git: field('g'),
    folder: field('f'),
    platform: kernel?.toLowerCase() ?? null,
    arch: machine,
  };
  // A machine with no POSIX `uname` (Windows' own OpenSSH answers through cmd.exe or PowerShell) is not one we run on.
  if (kernel === null || /windows|mingw|msys|cygwin/i.test(kernel)) return { ...base, ok: false, problem: 'not_posix' };
  try {
    await connection.sftp();
  } catch {
    return { ...base, ok: false, problem: 'no_sftp' };
  }
  if (base.folder === null) return { ...base, ok: false, problem: 'no_folder' };
  return { ...base, ok: true, problem: null };
}
