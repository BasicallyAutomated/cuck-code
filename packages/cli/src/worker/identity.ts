/**
 * The worker's device identity (A3.1): an Ed25519 key pair made on this machine at pairing, and what the hub said
 * back (its machine id). The private key never leaves the machine. It is kept in a file only its owner may read
 * (mode 0600, in a 0700 folder); the file is refused at load when anyone else may read it. The OS keychain
 * (`secret-tool`, Keychain, Credential Manager) is the planned home; the file is the portable fallback that works
 * on a headless worker today.
 */
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { base64url } from '../../../tool-host/src/wire/worker-auth.ts';

export interface StoredIdentity {
  readonly version: 1;
  readonly hubUrl: string;
  /** Null until the hub accepted the pairing. */
  readonly machineId: string | null;
  readonly publicKey: string;
  /** PKCS#8, base64url. */
  readonly privateKey: string;
  /**
   * The app's certificate fingerprint pinned at pairing (L.18, ./pin.ts): 64 hex digits. Absent for a hub whose
   * certificate an authority vouches for (the usual TLS checks apply then).
   */
  readonly pin?: string;
}

export interface Identity {
  readonly stored: StoredIdentity;
  readonly sign: (payload: Uint8Array<ArrayBuffer>) => Promise<string>;
}

const FILE = 'identity.json';

const isKeyPair = (value: unknown): value is webcrypto.CryptoKeyPair =>
  typeof value === 'object' && value !== null && 'privateKey' in value && 'publicKey' in value;

/** A new Ed25519 key pair, extractable (it is written to the identity file once). */
export async function ed25519Pair(): Promise<webcrypto.CryptoKeyPair> {
  const generated: unknown = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  if (!isKeyPair(generated)) throw new Error('this runtime cannot make Ed25519 key pairs');
  return generated;
}

/** A key pair's two halves as stored: the raw public key and the PKCS#8 private key, both base64url. */
export async function exportPair(pair: webcrypto.CryptoKeyPair): Promise<{ publicKey: string; privateKey: string }> {
  const publicKey = new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey));
  const privateKey = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', pair.privateKey));
  return { publicKey: base64url.encode(publicKey), privateKey: base64url.encode(privateKey) };
}

/** Signs with a stored PKCS#8 private key (imported once, not extractable). */
export function ed25519Signer(privateKey: string): (payload: Uint8Array<ArrayBuffer>) => Promise<string> {
  let key: Promise<webcrypto.CryptoKey> | null = null;
  return async (payload) => {
    key ??= webcrypto.subtle.importKey('pkcs8', base64url.decode(privateKey), { name: 'Ed25519' }, false, ['sign']);
    const signed = await webcrypto.subtle.sign({ name: 'Ed25519' }, await key, payload);
    return base64url.encode(new Uint8Array(signed));
  };
}

export async function newIdentity(hubUrl: string): Promise<Identity> {
  const { publicKey, privateKey } = await exportPair(await ed25519Pair());
  return fromStored({ version: 1, hubUrl, machineId: null, publicKey, privateKey });
}

function fromStored(stored: StoredIdentity): Identity {
  return { stored, sign: ed25519Signer(stored.privateKey) };
}

/** Writes `value` as JSON to `file` (mode 0600) in `dir` (mode 0700): a file holding a private key. */
export async function writePrivateJson(dir: string, file: string, value: unknown): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const target = path.join(dir, file);
  await writeFile(target, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(target, 0o600);
}

/** The parsed JSON of a private-key file; null when it does not exist; throws when others may read it. */
export async function readPrivateJson(file: string): Promise<unknown> {
  let info;
  try {
    info = await stat(file);
  } catch {
    return null;
  }
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0)
    throw new Error(`${file} may be read by other users; run chmod 600 on it (the device key is in it)`);
  return JSON.parse(await readFile(file, 'utf8')) as unknown;
}

export async function saveIdentity(dir: string, identity: StoredIdentity): Promise<void> {
  await writePrivateJson(dir, FILE, identity);
}

/** The stored identity, or null when this machine was never paired; throws when the file is readable by others. */
export async function loadIdentity(dir: string): Promise<Identity | null> {
  const file = path.join(dir, FILE);
  const value = await readPrivateJson(file);
  if (value === null) return null;
  const parsed = value as Partial<StoredIdentity>;
  if (
    parsed.version !== 1 ||
    typeof parsed.hubUrl !== 'string' ||
    typeof parsed.publicKey !== 'string' ||
    typeof parsed.privateKey !== 'string' ||
    !(parsed.machineId === null || typeof parsed.machineId === 'string') ||
    !(parsed.pin === undefined || typeof parsed.pin === 'string')
  )
    throw new Error(`${file} is not a worker identity`);
  return fromStored({
    version: 1,
    hubUrl: parsed.hubUrl,
    machineId: parsed.machineId,
    publicKey: parsed.publicKey,
    privateKey: parsed.privateKey,
    ...(parsed.pin === undefined ? {} : { pin: parsed.pin }),
  });
}
