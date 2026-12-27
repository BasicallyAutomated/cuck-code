/** code: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  CancelCodeSessionTimerResult,
  CodeSessionRunsOn,
  CodeProjectDeleted,
  CodeProjectDeletion,
  GetClaudeCodeContextResult,
  GetCodeSessionClaudeAccountsResult,
  GetCodeSessionClaudeCodeResult,
  GetCodeUltrareviewResult,
  ListCodeChatStripResult,
  ListCodeSessionTimersResult,
  ListCodeShelfResult,
  ListPinnedCodeSessionsResult,
  PurgeCodeSessionsResult,
  ListProjectlessChatsResult,
  MarkCodeSessionSeenResult,
  MoveProjectlessChatRequest,
  SetCodeSessionRunsOnRequest,
  StartCodeUltrareviewRequest,
  StartCodeUltrareviewResult,
  StartProjectlessChatRequest,
  SyncClaudeCodeSessionsRequest,
  SyncClaudeCodeSessionsResult,
} from '../../../../src/api/contract/index.ts';
import {
  cancelCodeSessionTimerResultSchema,
  codeSessionRunsOnSchema,
  codeProjectDeletedSchema,
  codeProjectDeletionSchema,
  getClaudeCodeContextResultSchema,
  getCodeSessionClaudeAccountsResultSchema,
  getCodeSessionClaudeCodeResultSchema,
  getCodeUltrareviewResultSchema,
  listCodeChatStripResultSchema,
  listCodeSessionTimersResultSchema,
  listCodeShelfResultSchema,
  listPinnedCodeSessionsResultSchema,
  purgeCodeSessionsResultSchema,
  listProjectlessChatsResultSchema,
  markCodeSessionSeenResultSchema,
  moveProjectlessChatRequestSchema,
  setCodeSessionRunsOnRequestSchema,
  startCodeUltrareviewRequestSchema,
  startCodeUltrareviewResultSchema,
  startProjectlessChatRequestSchema,
  syncClaudeCodeSessionsRequestSchema,
  syncClaudeCodeSessionsResultSchema,
} from '../../../../src/api/worker/http/code.ts';

describe('code schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof codeSessionRunsOnSchema>>().toEqualTypeOf<CodeSessionRunsOn>();
    expectTypeOf<z.infer<typeof setCodeSessionRunsOnRequestSchema>>().toEqualTypeOf<SetCodeSessionRunsOnRequest>();
    expectTypeOf<z.infer<typeof codeProjectDeletionSchema>>().toEqualTypeOf<CodeProjectDeletion>();
    expectTypeOf<z.infer<typeof codeProjectDeletedSchema>>().toEqualTypeOf<CodeProjectDeleted>();
    expectTypeOf<
      z.infer<typeof getCodeSessionClaudeCodeResultSchema>
    >().toEqualTypeOf<GetCodeSessionClaudeCodeResult>();
    expectTypeOf<z.infer<typeof getClaudeCodeContextResultSchema>>().toEqualTypeOf<GetClaudeCodeContextResult>();
    expectTypeOf<z.infer<typeof syncClaudeCodeSessionsResultSchema>>().toEqualTypeOf<SyncClaudeCodeSessionsResult>();
    expectTypeOf<z.infer<typeof syncClaudeCodeSessionsRequestSchema>>().toEqualTypeOf<SyncClaudeCodeSessionsRequest>();
    expectTypeOf<z.infer<typeof listProjectlessChatsResultSchema>>().toEqualTypeOf<ListProjectlessChatsResult>();
    expectTypeOf<z.infer<typeof startProjectlessChatRequestSchema>>().toEqualTypeOf<StartProjectlessChatRequest>();
    expectTypeOf<z.infer<typeof moveProjectlessChatRequestSchema>>().toEqualTypeOf<MoveProjectlessChatRequest>();
    expectTypeOf<z.infer<typeof listPinnedCodeSessionsResultSchema>>().toEqualTypeOf<ListPinnedCodeSessionsResult>();
    expectTypeOf<z.infer<typeof startCodeUltrareviewResultSchema>>().toEqualTypeOf<StartCodeUltrareviewResult>();
    expectTypeOf<z.infer<typeof startCodeUltrareviewRequestSchema>>().toEqualTypeOf<StartCodeUltrareviewRequest>();
    expectTypeOf<z.infer<typeof getCodeUltrareviewResultSchema>>().toEqualTypeOf<GetCodeUltrareviewResult>();
    expectTypeOf<z.infer<typeof listCodeChatStripResultSchema>>().toEqualTypeOf<ListCodeChatStripResult>();
    expectTypeOf<z.infer<typeof markCodeSessionSeenResultSchema>>().toEqualTypeOf<MarkCodeSessionSeenResult>();
    expectTypeOf<
      z.infer<typeof getCodeSessionClaudeAccountsResultSchema>
    >().toEqualTypeOf<GetCodeSessionClaudeAccountsResult>();
    expectTypeOf<z.infer<typeof listCodeShelfResultSchema>>().toEqualTypeOf<ListCodeShelfResult>();
    expectTypeOf<z.infer<typeof purgeCodeSessionsResultSchema>>().toEqualTypeOf<PurgeCodeSessionsResult>();
    expectTypeOf<z.infer<typeof listCodeSessionTimersResultSchema>>().toEqualTypeOf<ListCodeSessionTimersResult>();
    expectTypeOf<z.infer<typeof cancelCodeSessionTimerResultSchema>>().toEqualTypeOf<CancelCodeSessionTimerResult>();
    // @gen:schema-types
  });
});
