/**
 * The worker gateway's TLS certificate (L.18): ONE self-signed certificate per app folder, made the first time the
 * gateway runs, and kept for good. Its private key is sealed at rest under the app secret's `worker-gateway` key
 * (server/core/secrets: the vault), so the file beside the database holds nothing usable on its own. A worker pins
 * the certificate's SHA-256 fingerprint at pairing and refuses any other (packages/cli/src/worker/pin.ts).
 *
 * Node makes key pairs but not certificates, and a new dependency (or `openssl`, absent on Windows) is not worth one
 * fixed shape: so the certificate is encoded here, by hand, in DER. ECDSA P-256 with SHA-256, version 3, a random
 * serial, CN = the product name, valid from a day ago to 9999-12-31 (RFC 5280 § 4.1.2.5: no defined end; the pin,
 * not the dates, is what a worker checks), one extension (basicConstraints: not a CA). P-256 rather than Ed25519 so
 * the same certificate can later serve the LAN page to phones (L.17 Intake), whose browsers do not take Ed25519.
 */
import { createHash, createSign, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto';

const lengthOf = (n: number): number[] =>
  n < 0x80
    ? [n]
    : n < 0x100
      ? [0x81, n]
      : n < 0x10000
        ? [0x82, n >> 8, n & 0xff]
        : [0x83, n >> 16, (n >> 8) & 0xff, n & 0xff];

const tlv = (tag: number, ...parts: readonly Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag, ...lengthOf(body.length)]), body]);
};
const sequence = (...parts: readonly Buffer[]): Buffer => tlv(0x30, ...parts);
const setOf = (...parts: readonly Buffer[]): Buffer => tlv(0x31, ...parts);
const explicit = (n: number, inner: Buffer): Buffer => tlv(0xa0 + n, inner);

/** An OBJECT IDENTIFIER from its dotted form. */
export function oid(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number);
  const bytes: number[] = [first * 40 + second];
  for (const arc of rest) {
    const chunk: number[] = [arc & 0x7f];
    for (let value = Math.floor(arc / 128); value > 0; value = Math.floor(value / 128))
      chunk.unshift((value & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

/** A non-negative INTEGER from big-endian bytes (leading zeros dropped, a 0x00 added when the top bit is set). */
const integer = (bytes: Buffer): Buffer => {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  const body = bytes.subarray(start);
  return tlv(0x02, (body[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), body]) : body);
};

const two = (n: number): string => String(n).padStart(2, '0');
/** UTCTime before 2050, GeneralizedTime from then on (RFC 5280 § 4.1.2.5). */
const time = (date: Date): Buffer => {
  const rest = `${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`;
  const year = date.getUTCFullYear();
  return year < 2050
    ? tlv(0x17, Buffer.from(`${two(year % 100)}${rest}`, 'ascii'))
    : tlv(0x18, Buffer.from(`${String(year)}${rest}`, 'ascii'));
};

const ECDSA_WITH_SHA256 = sequence(oid('1.2.840.10045.4.3.2'));
const NOT_AFTER = new Date(Date.UTC(9999, 11, 31, 23, 59, 59));

export interface GatewayCertificate {
  /** PEM. */
  readonly certificate: string;
  /** PKCS#8 PEM (sealed before it is written anywhere). */
  readonly privateKey: string;
  /** SHA-256 of the certificate's DER, `AB:CD:…` (as `X509Certificate.fingerprint256` prints it). */
  readonly fingerprint: string;
}

const pem = (label: string, der: Buffer): string =>
  `-----BEGIN ${label}-----\n${(der.toString('base64').match(/.{1,64}/g) ?? []).join('\n')}\n-----END ${label}-----\n`;

/** The SHA-256 fingerprint of a certificate's DER, `AB:CD:…`. */
export function fingerprintOfDer(der: Uint8Array): string {
  const hex = createHash('sha256').update(der).digest('hex').toUpperCase();
  return (hex.match(/.{2}/g) ?? []).join(':');
}

/** The fingerprint of a PEM certificate (Node's own parse, so a malformed one throws here, not at the handshake). */
export const fingerprintOfPem = (certificate: string): string => fingerprintOfDer(new X509Certificate(certificate).raw);

/** A new self-signed certificate and its key. */
export function makeGatewayCertificate(commonName: string, now: Date): GatewayCertificate {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const name = sequence(setOf(sequence(oid('2.5.4.3'), tlv(0x0c, Buffer.from(commonName.slice(0, 64), 'utf8')))));
  const notCa = sequence(oid('2.5.29.19'), tlv(0x01, Buffer.from([0xff])), tlv(0x04, sequence()));
  const tbs = sequence(
    explicit(0, integer(Buffer.from([2]))),
    integer(Buffer.concat([Buffer.from([0x01]), randomBytes(15)])),
    ECDSA_WITH_SHA256,
    name,
    sequence(time(new Date(now.getTime() - 86_400_000)), time(NOT_AFTER)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    explicit(3, sequence(notCa)),
  );
  const signature = createSign('sha256').update(tbs).sign(privateKey);
  const der = sequence(tbs, ECDSA_WITH_SHA256, tlv(0x03, Buffer.from([0]), signature));
  return {
    certificate: pem('CERTIFICATE', der),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    fingerprint: fingerprintOfDer(der),
  };
}
