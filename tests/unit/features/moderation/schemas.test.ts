/** Trust and safety: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  ActOnModerationCasesRequest,
  BlockedPeople,
  BlockedPerson,
  BlockPersonRequest,
  CreateMuteRequest,
  CreateReportRequest,
  ModerationCase,
  ModerationCaseDetail,
  ModerationCases,
  Mute,
  Mutes,
  Report,
} from '../../../../src/api/contract/index.ts';
import {
  actOnModerationCasesRequestSchema,
  blockedPeopleSchema,
  blockedPersonSchema,
  blockPersonRequestSchema,
  createMuteRequestSchema,
  createReportRequestSchema,
  moderationCaseDetailSchema,
  moderationCaseSchema,
  moderationCasesSchema,
  muteSchema,
  mutesSchema,
  reportSchema,
} from '../../../../src/api/worker/http/moderation.ts';

describe('moderation schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof reportSchema>>().toEqualTypeOf<Report>();
    expectTypeOf<z.infer<typeof createReportRequestSchema>>().toEqualTypeOf<CreateReportRequest>();
    expectTypeOf<z.infer<typeof blockedPersonSchema>>().toEqualTypeOf<BlockedPerson>();
    expectTypeOf<z.infer<typeof blockedPeopleSchema>>().toEqualTypeOf<BlockedPeople>();
    expectTypeOf<z.infer<typeof blockPersonRequestSchema>>().toEqualTypeOf<BlockPersonRequest>();
    expectTypeOf<z.infer<typeof muteSchema>>().toEqualTypeOf<Mute>();
    expectTypeOf<z.infer<typeof mutesSchema>>().toEqualTypeOf<Mutes>();
    expectTypeOf<z.infer<typeof createMuteRequestSchema>>().toEqualTypeOf<CreateMuteRequest>();
    expectTypeOf<z.infer<typeof moderationCaseSchema>>().toEqualTypeOf<ModerationCase>();
    expectTypeOf<z.infer<typeof moderationCaseDetailSchema>>().toEqualTypeOf<ModerationCaseDetail>();
    expectTypeOf<z.infer<typeof moderationCasesSchema>>().toEqualTypeOf<ModerationCases>();
    expectTypeOf<z.infer<typeof actOnModerationCasesRequestSchema>>().toEqualTypeOf<ActOnModerationCasesRequest>();
    // @gen:schema-types
  });
});
