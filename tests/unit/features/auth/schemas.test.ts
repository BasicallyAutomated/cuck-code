/** auth: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  CompleteOnboardingRequest,
  CompleteOnboardingResult,
  GetOnboardingResult,
} from '../../../../src/api/contract/index.ts';
import {
  completeOnboardingRequestSchema,
  completeOnboardingResultSchema,
  getOnboardingResultSchema,
} from '../../../../src/api/worker/http/auth.ts';

describe('auth schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof getOnboardingResultSchema>>().toEqualTypeOf<GetOnboardingResult>();
    expectTypeOf<z.infer<typeof completeOnboardingResultSchema>>().toEqualTypeOf<CompleteOnboardingResult>();
    expectTypeOf<z.infer<typeof completeOnboardingRequestSchema>>().toEqualTypeOf<CompleteOnboardingRequest>();
    // @gen:schema-types
  });
});
