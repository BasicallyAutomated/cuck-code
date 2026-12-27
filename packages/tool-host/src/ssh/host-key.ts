/**
 * SSH host keys, pinned (A6.1; the SSH machines of server/features/machines/ssh and the SSH targets of
 * server/features/ssh-targets): reading a public host key, its `SHA256:` fingerprint, the host names, users and ports
 * that may be given to ssh, and POSIX quoting. Pure and dependency-free: it builds text and reads text, so every side
 * that connects (the engine's own SSH client, a worker's `ssh` command) pins the same way.
 */
import { createHash } from 'node:crypto';

/**
 * The host-key types we pin, and the signature algorithms each may sign with. An RSA key's blob says `ssh-rsa`; the
 * algorithms that sign with it are the SHA-2 ones (never SHA-1).
 */
export const HOST_KEY_TYPES: Readonly<Record<string, string>> = {
  'ssh-ed25519': 'ssh-ed25519',
  'ecdsa-sha2-nistp256': 'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384': 'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521': 'ecdsa-sha2-nistp521',
  'ssh-rsa': 'rsa-sha2-512,rsa-sha2-256',
};

/** The signature algorithms a pinned key of `type` may be verified with (empty: not a type we pin). */
export function hostKeyAlgorithms(type: string): readonly string[] {
  const algorithms = Object.hasOwn(HOST_KEY_TYPES, type) ? HOST_KEY_TYPES[type] : undefined;
  return algorithms === undefined ? [] : algorithms.split(',');
}

export interface PinnedHostKey {
  /** The key's type as its blob names it (`ssh-ed25519`). */
  readonly type: string;
  /** The blob, base64 as in a known-hosts line. */
  readonly blob: string;
  /** `SHA256:…`, as `ssh-keygen -l` prints it. */
  readonly fingerprint: string;
}

const HOST = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const IPV6 = /^[0-9A-Fa-f:]{2,45}$/;
const USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;

export const validHost = (host: string): boolean => HOST.test(host) || (host.includes(':') && IPV6.test(host));
export const validUser = (user: string): boolean => USER.test(user);
export const validPort = (port: number): boolean => Number.isInteger(port) && port >= 1 && port <= 65_535;

/** `SHA256:<base64 without padding>` of a key blob. */
export function fingerprintOf(blob: Buffer): string {
  return `SHA256:${createHash('sha256').update(blob).digest('base64').replace(/=+$/, '')}`;
}

/**
 * Reads a public host key (`ssh-ed25519 AAAA… [comment]`, or a known-hosts / keyscan line with the host in front).
 * Null unless the type is one we pin and the blob really is a key of that type (its own first field names it).
 */
export function parseHostKey(line: string): PinnedHostKey | null {
  const words = line.trim().split(/\s+/);
  const at = words.findIndex((word) => Object.hasOwn(HOST_KEY_TYPES, word));
  if (at < 0) return null;
  const type = words[at] ?? '';
  const encoded = words[at + 1] ?? '';
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length > 4096) return null;
  const blob = Buffer.from(encoded, 'base64');
  if (blob.length < 8 || blob.toString('base64') !== encoded) return null;
  const nameLength = blob.readUInt32BE(0);
  if (nameLength !== Buffer.byteLength(type) || blob.subarray(4, 4 + nameLength).toString('latin1') !== type)
    return null;
  return { type, blob: encoded, fingerprint: fingerprintOf(blob) };
}

/** A key's blob (as a server presents it) as a pinned key, or null when it is not a type we pin. */
export function hostKeyOfBlob(blob: Buffer): PinnedHostKey | null {
  if (blob.length < 8) return null;
  const nameLength = blob.readUInt32BE(0);
  if (nameLength > 64 || 4 + nameLength > blob.length) return null;
  const type = blob.subarray(4, 4 + nameLength).toString('latin1');
  return parseHostKey(`${type} ${blob.toString('base64')}`);
}

/** The keys `ssh-keyscan` printed (one per type), each parsed; lines it could not read are left out. */
export function parseKeyscan(output: string): readonly PinnedHostKey[] {
  const keys: PinnedHostKey[] = [];
  for (const line of output.split('\n')) {
    if (line.startsWith('#')) continue;
    const key = parseHostKey(line);
    if (key !== null && !keys.some((known) => known.blob === key.blob)) keys.push(key);
  }
  return keys;
}

/** POSIX single quotes: the text is one word, never parsed by the shell. */
export const shellQuote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
