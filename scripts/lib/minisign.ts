/**
 * Verifies a Tauri updater signature the way the app will (minisign, Ed25519), before a release is published: the
 * public key is tauri.conf.json's `plugins.updater.pubkey` and a signature is a bundle's `.sig`, each the base64 of a
 * minisign text file, as `tauri signer generate` and `tauri build` write them.
 *
 *   public key: `untrusted comment: …` \n base64("Ed" ‖ key id[8] ‖ Ed25519 key[32])
 *   signature:  `untrusted comment: …` \n base64("Ed"|"ED" ‖ key id[8] ‖ signature[64])
 *               `trusted comment: <text>` \n base64(global signature[64])
 *
 * "ED" signs the BLAKE2b-512 of the file, "Ed" the file itself; the global signature covers the signature and the
 * trusted comment, where `tauri build` records `version:<app version>` (what `requireSignedVersion` checks).
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';

export interface MinisignPublicKey {
  /** The key id, as minisign prints it (upper-case hex, most significant byte first). */
  readonly keyId: string;
  readonly key: KeyObject;
}

export interface VerifiedSignature {
  readonly keyId: string;
  /** The trusted comment's tab-separated `name:value` fields (`timestamp`, `file`, `version`). */
  readonly trusted: Readonly<Record<string, string>>;
}

const LINE = /\r?\n/;

/** The decoded lines of a base64 minisign file (Tauri's encoding of keys and signatures). */
function lines(base64: string, what: string): string[] {
  const text = Buffer.from(base64.trim(), 'base64').toString('utf8');
  const all = text.split(LINE).filter((line) => line !== '');
  if (!all[0]?.startsWith('untrusted comment:')) throw new Error(`${what} is not a base64 minisign file`);
  return all;
}

/** Minisign shows the 8 key-id bytes little-endian-reversed: `9F2E35C223893138`. */
const keyIdOf = (bytes: Buffer): string => Buffer.from(bytes).reverse().toString('hex').toUpperCase();

export function parsePublicKey(base64: string): MinisignPublicKey {
  const raw = Buffer.from(lines(base64, 'the public key')[1] ?? '', 'base64');
  if (raw.length !== 42 || raw.subarray(0, 2).toString('latin1') !== 'Ed') {
    throw new Error('the public key is not an Ed25519 minisign key');
  }
  const x = raw.subarray(10).toString('base64url');
  return {
    keyId: keyIdOf(raw.subarray(2, 10)),
    key: createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' }),
  };
}

/** Checks `signature` (a `.sig` file's text) over `data` against `publicKey`; throws saying what is wrong. */
export function verifySignature(publicKey: MinisignPublicKey, signature: string, data: Buffer): VerifiedSignature {
  const [, box, trustedLine, globalLine] = lines(signature, 'the signature');
  const raw = Buffer.from(box ?? '', 'base64');
  const algorithm = raw.subarray(0, 2).toString('latin1');
  if (raw.length !== 74 || (algorithm !== 'Ed' && algorithm !== 'ED')) throw new Error('not a minisign signature');
  const keyId = keyIdOf(raw.subarray(2, 10));
  if (keyId !== publicKey.keyId) {
    throw new Error(`signed with key ${keyId}, but the app trusts key ${publicKey.keyId}`);
  }
  const signed = algorithm === 'ED' ? createHash('blake2b512').update(data).digest() : data;
  if (!verify(null, signed, publicKey.key, raw.subarray(10))) throw new Error('the signature does not match the file');
  const prefix = 'trusted comment: ';
  if (!trustedLine?.startsWith(prefix)) throw new Error('the signature has no trusted comment');
  const comment = trustedLine.slice(prefix.length);
  const global = Buffer.from(globalLine ?? '', 'base64');
  if (!verify(null, Buffer.concat([raw.subarray(10), Buffer.from(comment, 'utf8')]), publicKey.key, global)) {
    throw new Error('the trusted comment does not match its signature');
  }
  const trusted: Record<string, string> = {};
  for (const field of comment.split('\t')) {
    const colon = field.indexOf(':');
    if (colon > 0) trusted[field.slice(0, colon)] = field.slice(colon + 1);
  }
  return { keyId, trusted };
}
