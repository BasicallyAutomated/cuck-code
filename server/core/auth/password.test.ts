/**
 * Account passwords (./password.ts): what must hold for every password, not just the examples. A hash verifies the
 * password it was made from and no other (after NFKC, which makes two spellings of one character the same); it is a
 * fresh PHC string each time (a new salt); and a stored string that is malformed or asks for absurd parameters is
 * refused without deriving anything.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ARGON2_PARAMS, dummyHash, hashPassword, needsRehash, verifyPassword } from './password.ts';

// Each argon2id run costs 19 MiB and some tens of milliseconds: a few runs per property are enough to state it.
const RUNS = { numRuns: 12 } as const;
const password = fc.string({ minLength: 1, maxLength: 64, unit: 'grapheme' });

describe('account passwords (argon2id)', () => {
  it('a hash verifies the password it was made from, for every password', async () => {
    await fc.assert(
      fc.asyncProperty(password, async (p) => {
        expect(await verifyPassword(p, await hashPassword(p))).toBe(true);
      }),
      RUNS,
    );
  });

  it('a hash refuses every other password', async () => {
    await fc.assert(
      fc.asyncProperty(password, password, async (p, q) => {
        fc.pre(p.normalize('NFKC') !== q.normalize('NFKC'));
        expect(await verifyPassword(q, await hashPassword(p))).toBe(false);
      }),
      RUNS,
    );
  });

  it('treats two spellings of the same characters as one password (NFKC)', async () => {
    const composed = 'café-password';
    const decomposed = 'café-password';
    expect(await verifyPassword(decomposed, await hashPassword(composed))).toBe(true);
  });

  it('salts every hash: the same password never hashes the same twice', async () => {
    const [a, b] = await Promise.all([hashPassword('same password'), hashPassword('same password')]);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
  });

  it('answers false, never throws, for a malformed or out-of-bounds stored string', async () => {
    const good = await hashPassword('the password');
    const [, , , , salt, key] = good.split('$');
    const malformed = [
      '',
      'plain text',
      'scrypt$32768$8$1$c2FsdA$a2V5',
      good.replace('argon2id', 'argon2i'),
      `$argon2id$v=19$m=999999999,t=2,p=1$${salt ?? ''}$${key ?? ''}`,
      `$argon2id$v=19$m=19456,t=999,p=1$${salt ?? ''}$${key ?? ''}`,
      `$argon2id$v=19$m=19456,t=2,p=0$${salt ?? ''}$${key ?? ''}`,
      `$argon2id$v=19$m=19456,t=2,p=1$AA$${key ?? ''}`,
    ];
    for (const stored of malformed) expect(await verifyPassword('the password', stored)).toBe(false);
  });

  it('says when a stored hash should be made again', async () => {
    expect(needsRehash(await hashPassword('the password'))).toBe(false);
    const weaker = (await hashPassword('the password')).replace(`m=${String(ARGON2_PARAMS.memory)}`, 'm=8192');
    expect(needsRehash(weaker)).toBe(true);
    expect(needsRehash('scrypt$32768$8$1$c2FsdA$a2V5')).toBe(true);
  });

  it('keeps a dummy hash that verifies nothing a person would type', async () => {
    const dummy = await dummyHash();
    expect(await dummyHash()).toBe(dummy);
    expect(await verifyPassword('the password', dummy)).toBe(false);
  });
});
