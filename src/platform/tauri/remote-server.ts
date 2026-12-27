/**
 * Where the desktop window works (`Platform.localEngine.server`) over the commands of src-tauri/src/remote.rs
 * (granted to the main window by src-tauri/capabilities/remote.json, desktop only): this computer, or a server
 * reached over HTTPS pinned to the certificate the person checked. Loaded on first use.
 *
 * The password passes through here once, on its way to Rust (which hands it to a short-lived process's stdin and
 * keeps only the server's session cookie); it is never stored or logged.
 */
import { invoke } from '@tauri-apps/api/core';
import type {
  PlatformRemoteServer,
  RemoteServerError,
  RemoteServerProbe,
  RemoteServerState,
  RemoteServerStatus,
} from '../types.ts';

/** Every code src-tauri/src/remote.rs `RemoteError` answers (`satisfies`: one missing from the type fails typecheck). */
const REMOTE_SERVER_ERRORS = [
  'not-enabled',
  'invalid-address',
  'plain-http',
  'invalid-fingerprint',
  'unreachable',
  'not-tls',
  'wrong-password',
  'locked',
  'pin-mismatch',
  'not-a-server',
  'engine-missing',
  'failed',
] as const satisfies readonly RemoteServerError[];

const STATES: readonly RemoteServerState[] = ['connecting', 'ready', 'signed-out', 'pin-mismatch', 'unreachable'];
const HEX = /^[0-9a-f]{64}$/;

/** The error code a command rejected with (a known code, or `failed`). */
export function remoteErrorOf(reason: unknown): RemoteServerError {
  return REMOTE_SERVER_ERRORS.find((code) => code === reason) ?? 'failed';
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/** The status Rust answers, checked (anything malformed is a failure, never a guess). */
export function parseRemoteStatus(value: unknown): RemoteServerStatus {
  const status = record(value);
  if (status?.['mode'] === 'local') return { mode: 'local' };
  const url = status?.['url'];
  const fingerprint = status?.['fingerprint'];
  const state = STATES.find((known) => known === status?.['state']);
  if (status?.['mode'] === 'server' && typeof url === 'string' && typeof fingerprint === 'string' && state) {
    if (url.startsWith('https://') && HEX.test(fingerprint)) return { mode: 'server', url, fingerprint, state };
  }
  throw new Error('failed');
}

function parseProbe(value: unknown): RemoteServerProbe {
  const probe = record(value);
  const url = probe?.['url'];
  const fingerprint = probe?.['fingerprint'];
  if (typeof url === 'string' && url.startsWith('https://') && typeof fingerprint === 'string' && HEX.test(fingerprint))
    return { url, fingerprint };
  throw new Error('failed');
}

async function call<T>(
  command: string,
  args: Record<string, string> | undefined,
  parse: (value: unknown) => T,
): Promise<T> {
  let value: unknown;
  try {
    value = await invoke<unknown>(command, args);
  } catch (reason) {
    throw new Error(remoteErrorOf(reason), { cause: reason });
  }
  return parse(value);
}

export function createTauriRemoteServer(): PlatformRemoteServer {
  return {
    status: () => call('remote_status', undefined, parseRemoteStatus),
    probe: (address) => call('remote_probe', { url: address }, parseProbe),
    connect: (url, fingerprint, password) => call('remote_connect', { url, fingerprint, password }, () => undefined),
    disconnect: () => call('remote_disconnect', undefined, () => undefined),
  };
}
