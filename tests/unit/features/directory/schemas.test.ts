/** directory: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  ChangeOwnPasswordRequest,
  CreatePersonRequest,
  DirectoryPerson,
  DirectoryPersonList,
  PasswordChangeResult,
  ResetPersonPasswordRequest,
  UpdatePersonRequest,
} from '../../../../src/api/contract/index.ts';
import {
  changeOwnPasswordRequestSchema,
  createPersonRequestSchema,
  directoryPersonListSchema,
  directoryPersonSchema,
  passwordChangeResultSchema,
  resetPersonPasswordRequestSchema,
  updatePersonRequestSchema,
} from '../../../../src/api/worker/http/directory.ts';

describe('directory schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof directoryPersonSchema>>().toEqualTypeOf<DirectoryPerson>();
    expectTypeOf<z.infer<typeof directoryPersonListSchema>>().toEqualTypeOf<DirectoryPersonList>();
    expectTypeOf<z.infer<typeof createPersonRequestSchema>>().toEqualTypeOf<CreatePersonRequest>();
    expectTypeOf<z.infer<typeof updatePersonRequestSchema>>().toEqualTypeOf<UpdatePersonRequest>();
    expectTypeOf<z.infer<typeof resetPersonPasswordRequestSchema>>().toEqualTypeOf<ResetPersonPasswordRequest>();
    expectTypeOf<z.infer<typeof changeOwnPasswordRequestSchema>>().toEqualTypeOf<ChangeOwnPasswordRequest>();
    expectTypeOf<z.infer<typeof passwordChangeResultSchema>>().toEqualTypeOf<PasswordChangeResult>();
    // @gen:schema-types
  });
});
