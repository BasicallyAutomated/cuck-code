import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bytesToBase64Url, base64UrlToBytes } from './base64.ts';
import { base32ToBytes, bytesToBase32, otpauthUri, totp, verifyTotp } from './totp.ts';

/** RFC 6238 appendix B: the ASCII secret "12345678901234567890", SHA-1, 8 digits. */
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const VECTORS = [
  [59, '94287082'],
  [1_111_111_109, '07081804'],
  [1_111_111_111, '14050471'],
  [1_234_567_890, '89005924'],
  [2_000_000_000, '69279037'],
  [20_000_000_000, '65353130'],
] as const;

describe('totp', () => {
  it('matches the RFC 6238 test vectors', async () => {
    for (const [seconds, code] of VECTORS) {
      expect(await totp(RFC_SECRET, seconds * 1000, { digits: 8 })).toBe(code);
    }
  });

  it('accepts the step before and after (clock drift), and answers which step matched', async () => {
    const now = 1_700_000_000_000;
    const previous = await totp(RFC_SECRET, now - 30_000);
    const next = await totp(RFC_SECRET, now + 30_000);
    expect(await verifyTotp(RFC_SECRET, previous, now)).toBe(Math.floor(now / 30_000) - 1);
    expect(await verifyTotp(RFC_SECRET, next, now)).toBe(Math.floor(now / 30_000) + 1);
    expect(await verifyTotp(RFC_SECRET, await totp(RFC_SECRET, now - 90_000), now)).toBeNull();
    expect(await verifyTotp(RFC_SECRET, '12345', now)).toBeNull();
    expect(await verifyTotp(RFC_SECRET, 'abcdef', now)).toBeNull();
  });

  it('round-trips base32 and base64url', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        expect([...base32ToBytes(bytesToBase32(bytes))]).toEqual([...bytes]);
        expect([...base64UrlToBytes(bytesToBase64Url(bytes))]).toEqual([...bytes]);
        expect(bytesToBase64Url(bytes)).toMatch(/^[A-Za-z0-9_-]*$/);
      }),
    );
    expect(() => base32ToBytes('not base32!')).toThrow();
    expect([...base32ToBytes('jbsw y3dp')]).toEqual([...base32ToBytes('JBSWY3DP')]);
  });

  it('writes the Key Uri Format authenticator apps read', () => {
    const uri = otpauthUri({ secret: 'JBSWY3DPEHPK3PXP', issuer: 'Updraft', accountName: 'ada@example.com' });
    expect(uri).toBe(
      'otpauth://totp/Updraft:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Updraft&algorithm=SHA1&digits=6&period=30',
    );
  });
});
