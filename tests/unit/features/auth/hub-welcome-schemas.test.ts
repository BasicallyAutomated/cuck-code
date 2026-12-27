/**
 * auth, the welcome inside AutoHUB (accounts phase 4a): each HTTP schema infers exactly its contract interface
 * (compile-time equality, as ./schemas.test.ts for the others), and the choice's schema takes the two choices only.
 */
import fc from 'fast-check';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  CompleteHubWelcomeRequest,
  CompleteHubWelcomeResult,
  GetHubWelcomeResult,
} from '../../../../src/api/contract/index.ts';
import {
  completeHubWelcomeRequestSchema,
  completeHubWelcomeResultSchema,
  getHubWelcomeResultSchema,
} from '../../../../src/api/worker/http/auth.ts';

describe('the hub welcome schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof getHubWelcomeResultSchema>>().toEqualTypeOf<GetHubWelcomeResult>();
    expectTypeOf<z.infer<typeof completeHubWelcomeRequestSchema>>().toEqualTypeOf<CompleteHubWelcomeRequest>();
    expectTypeOf<z.infer<typeof completeHubWelcomeResultSchema>>().toEqualTypeOf<CompleteHubWelcomeResult>();
  });

  it('takes the two choices, and nothing else', () => {
    expect(completeHubWelcomeRequestSchema.safeParse({ mode: 'create' }).success).toBe(true);
    const link = { mode: 'link', email: 'ada@example.com', password: 'p' };
    expect(completeHubWelcomeRequestSchema.safeParse(link).success).toBe(true);
    for (const body of [
      {},
      { mode: 'merge' },
      { mode: 'create', email: 'ada@example.com' },
      { mode: 'create', admin: true },
      { mode: 'link', email: 'ada@example.com' },
      { mode: 'link', email: 'not an email', password: 'p' },
      { ...link, password: '' },
      { ...link, password: 'p'.repeat(201) },
      { ...link, userId: 'someone' },
    ]) {
      expect(completeHubWelcomeRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it('property: a choice with any key of its own beside the known ones is refused', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }).filter((key) => !['mode', 'email', 'password', '__proto__'].includes(key)),
        fc.jsonValue(),
        fc.boolean(),
        (key, value, linking) => {
          const base = linking ? { mode: 'link', email: 'ada@example.com', password: 'p' } : { mode: 'create' };
          expect(completeHubWelcomeRequestSchema.safeParse({ ...base, [key]: value }).success).toBe(false);
        },
      ),
    );
  });

  it('the welcome answers one of its two shapes', () => {
    expect(getHubWelcomeResultSchema.safeParse({ required: false }).success).toBe(true);
    const asked = { required: true, hubName: 'H', name: '', email: null, addressTaken: false };
    expect(getHubWelcomeResultSchema.safeParse(asked).success).toBe(true);
    expect(getHubWelcomeResultSchema.safeParse({ ...asked, addressTaken: undefined }).success).toBe(false);
    expect(getHubWelcomeResultSchema.safeParse({ required: 'yes' }).success).toBe(false);
  });
});
