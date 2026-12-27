/**
 * The worker connection's handshake (A3.1; A0.4 § Recommendation › Auth), before either end attaches the socket to
 * the worker wire. No bearer secret ever crosses it: the machine holds an Ed25519 key pair, the hub holds only the
 * public key, and every connection answers a fresh challenge.
 *
 *   hub → worker   { type: 'auth.challenge', nonce }                       32 random bytes, base64url, one use
 *   worker → hub   { type: 'auth.pair', code, publicKey, report, signature }   once: a pairing code (one use, 10 min)
 *              or  { type: 'auth.connect', machineId, report, signature }      every later connection
 *   hub → worker   { type: 'auth.ok', machineId } | { type: 'auth.refused', reason }   then the wire, or a close
 *
 * The signature covers `signedPayload(...)`, which binds the purpose, the nonce and who is asking, so a signature made
 * for one connection, one machine or one pairing proves nothing for another. This file is pure: signing and checking
 * are the callers' (WebCrypto Ed25519 on both ends).
 */
import type { EnforcementReport } from '../protocol/tools.ts';
import type { WorkerFrame13Type } from '../protocol/worker-frames.ts';
import type { WorkerFrame15Type } from '../protocol/worker-trees.ts';

/** Where a worker dials on its hub (a WebSocket upgrade). */
export const WORKER_CONNECT_PATH = '/v1/machines/connect';
export const WORKER_AUTH_DOMAIN = 'tool-host-worker-auth-v1';
export const PAIRING_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_LENGTH = 8;
export const NONCE_BYTES = 32;
const CODE_SHAPE = new RegExp(`^[${PAIRING_CODE_ALPHABET}]{${String(PAIRING_CODE_LENGTH)}}$`);

/** What a worker says about itself when it connects (the hub completes the contract's MachineReport from it). */
export interface WorkerSelfReport {
  readonly name: string;
  readonly os: string;
  readonly arch: string;
  readonly toolHostVersion: string;
  readonly protocol: string;
  readonly tools: readonly string[];
  readonly sandboxes: boolean;
  readonly gpu: boolean;
  readonly enforcement: EnforcementReport | null;
  /** A one-way hash of the OS's machine id: the hub refuses Direct and Full on its own host by it. */
  readonly fingerprint: string;
  /** Protocol 1.3: the 1.3 (and 1.5: working trees) worker frames it serves (../protocol/negotiate.ts); absent = none. */
  readonly frames?: readonly (WorkerFrame13Type | WorkerFrame15Type)[];
}

export interface AuthChallenge {
  readonly type: 'auth.challenge';
  readonly nonce: string;
}

export interface AuthPair {
  readonly type: 'auth.pair';
  readonly code: string;
  /** The raw 32-byte Ed25519 public key, base64url. */
  readonly publicKey: string;
  readonly report: WorkerSelfReport;
  readonly signature: string;
}

export interface AuthConnect {
  readonly type: 'auth.connect';
  readonly machineId: string;
  readonly report: WorkerSelfReport;
  readonly signature: string;
}

/** `not_accepting`: the app's "Accept workers" switch is off (L.18); the worker keeps retrying until it is on. */
export type AuthRefusal =
  'bad_frame' | 'bad_code' | 'unknown_machine' | 'revoked' | 'bad_signature' | 'timeout' | 'not_accepting';

export type AuthAnswer =
  | { readonly type: 'auth.ok'; readonly machineId: string }
  | { readonly type: 'auth.refused'; readonly reason: AuthRefusal };

/** The exact bytes a worker signs. */
export function signedPayload(
  kind: 'pair' | 'connect',
  nonce: string,
  subject: { readonly machineId: string } | { readonly code: string; readonly publicKey: string },
): Uint8Array<ArrayBuffer> {
  const who = 'machineId' in subject ? subject.machineId : `${normalizeCode(subject.code)}\n${subject.publicKey}`;
  return new TextEncoder().encode(`${WORKER_AUTH_DOMAIN}\n${kind}\n${nonce}\n${who}`);
}

/** A typed code as the hub compares it: upper case, without spaces or dashes, look-alikes mapped (O→0, I/L→1). */
export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

/** Whether `code` (normalized) has the pairing code's shape. */
export function isPairingCode(code: string): boolean {
  const normal = normalizeCode(code);
  return CODE_SHAPE.test(normal);
}

const isString = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

/** Whether `value` is a well-formed self-report (the handshake's; the LAN swarm's prelude checks one too, L.23). */
export function isReport(value: unknown): value is WorkerSelfReport {
  if (typeof value !== 'object' || value === null) return false;
  const report = value as Record<string, unknown>;
  return (
    isString(report['name'], 80) &&
    isString(report['os'], 20) &&
    isString(report['arch'], 20) &&
    isString(report['toolHostVersion'], 40) &&
    isString(report['protocol'], 10) &&
    Array.isArray(report['tools']) &&
    report['tools'].length <= 200 &&
    report['tools'].every((tool) => isString(tool, 60)) &&
    typeof report['sandboxes'] === 'boolean' &&
    typeof report['gpu'] === 'boolean' &&
    (report['enforcement'] === null || typeof report['enforcement'] === 'object') &&
    isString(report['fingerprint'], 128)
  );
}

/** Parses the worker's answer to the challenge; null when it is not one. */
export function parseAuthAnswer(text: string): AuthPair | AuthConnect | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const frame = value as Record<string, unknown>;
  if (!isReport(frame['report']) || !isString(frame['signature'], 200)) return null;
  if (frame['type'] === 'auth.pair' && isString(frame['code'], 20) && isString(frame['publicKey'], 100))
    return {
      type: 'auth.pair',
      code: frame['code'],
      publicKey: frame['publicKey'],
      report: frame['report'],
      signature: frame['signature'],
    };
  if (frame['type'] === 'auth.connect' && isString(frame['machineId'], 60))
    return {
      type: 'auth.connect',
      machineId: frame['machineId'],
      report: frame['report'],
      signature: frame['signature'],
    };
  return null;
}

export const base64url = {
  encode(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(text: string): Uint8Array<ArrayBuffer> {
    if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('not base64url');
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  },
};

/** Checks an Ed25519 signature over `payload` with a raw public key (WebCrypto); false on any malformed input. */
export async function verifySignature(
  publicKey: string,
  payload: Uint8Array<ArrayBuffer>,
  signature: string,
): Promise<boolean> {
  try {
    const raw = base64url.decode(publicKey);
    const sig = base64url.decode(signature);
    if (raw.length !== 32 || sig.length !== 64) return false;
    const key = await crypto.subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, sig, payload);
  } catch {
    return false;
  }
}
