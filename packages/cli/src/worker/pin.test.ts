/** The worker's pin (L.18): what `--pin` accepts. The handshake and transfer checks are proven end to end in
 * server/features/machines/verify-worker-gateway.test.ts (a server presenting another certificate is refused). */
import { describe, expect, it } from 'vitest';
import { normalizePin, pinMatches } from './pin.ts';

const HEX = 'ab'.repeat(32);

describe('normalizePin', () => {
  it('takes the fingerprint as Settings shows it, or bare, or with a sha256: prefix', () => {
    const shown = (HEX.toUpperCase().match(/.{2}/g) ?? []).join(':');
    expect(normalizePin(shown)).toBe(HEX);
    expect(normalizePin(HEX)).toBe(HEX);
    expect(normalizePin(`sha256:${HEX}`)).toBe(HEX);
    expect(normalizePin(` ${shown} `)).toBe(HEX);
  });

  it('refuses anything that is not 32 bytes of hex', () => {
    expect(normalizePin('')).toBeNull();
    expect(normalizePin(HEX.slice(2))).toBeNull();
    expect(normalizePin(`${HEX}ab`)).toBeNull();
    expect(normalizePin(HEX.replace('a', 'g'))).toBeNull();
  });

  it('a socket that is not TLS never matches', () => {
    expect(pinMatches({}, HEX)).toBe(false);
    expect(pinMatches(null, HEX)).toBe(false);
  });
});
