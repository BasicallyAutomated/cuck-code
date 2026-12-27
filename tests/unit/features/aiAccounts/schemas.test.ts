/** AI accounts, models and the ledger: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  AccountReport,
  AiAccount,
  AiAccountGone,
  AiAccountList,
  AiAccountPatch,
  AiAccountUsage,
  AiBilledTo,
  AiPool,
  AiPoolList,
  CatalogueModel,
  ClaudeAccountAssignment,
  ClaudeDefaultAccount,
  ClaudeLaunchPlace,
  ClaudeSignInState,
  SetClaudeSessionsRequest,
  CreateAiAccountRequest,
  LedgerPage,
  LedgerRow,
  ModelCatalogue,
  ModelChain,
  ModelChainList,
  ModelBestPractices,
  ModelLadder,
  RoutingModeView,
  SetModelChainRequest,
  SetModelBestPracticesRequest,
  SetModelLadderRequest,
  SetRoutingModeRequest,
} from '../../../../src/api/contract/index.ts';
import {
  aiAccountGoneSchema,
  aiAccountListSchema,
  aiAccountPatchSchema,
  aiAccountSchema,
  aiAccountUsageSchema,
  aiBilledToSchema,
  aiPoolListSchema,
  aiPoolSchema,
  claudeAccountAssignmentSchema,
  claudeDefaultAccountSchema,
  claudeLaunchPlaceSchema,
  claudeSignInStateSchema,
  setClaudeSessionsRequestSchema,
  createAiAccountRequestSchema,
} from '../../../../src/api/worker/http/accounts.ts';
import { accountReportSchema, ledgerPageSchema, ledgerRowSchema } from '../../../../src/api/worker/http/ledger.ts';
import {
  catalogueModelSchema,
  modelCatalogueSchema,
  modelChainListSchema,
  modelChainSchema,
  modelBestPracticesSchema,
  modelLadderSchema,
  routingModeViewSchema,
  setModelChainRequestSchema,
  setModelBestPracticesRequestSchema,
  setModelLadderRequestSchema,
  setRoutingModeRequestSchema,
} from '../../../../src/api/worker/http/models.ts';

describe('ai accounts schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof aiAccountSchema>>().toEqualTypeOf<AiAccount>();
    expectTypeOf<z.infer<typeof aiAccountListSchema>>().toEqualTypeOf<AiAccountList>();
    expectTypeOf<z.infer<typeof createAiAccountRequestSchema>>().toEqualTypeOf<CreateAiAccountRequest>();
    expectTypeOf<z.infer<typeof aiAccountPatchSchema>>().toEqualTypeOf<AiAccountPatch>();
    expectTypeOf<z.infer<typeof aiAccountGoneSchema>>().toEqualTypeOf<AiAccountGone>();
    expectTypeOf<z.infer<typeof aiAccountUsageSchema>>().toEqualTypeOf<AiAccountUsage>();
    expectTypeOf<z.infer<typeof aiPoolSchema>>().toEqualTypeOf<AiPool>();
    expectTypeOf<z.infer<typeof aiPoolListSchema>>().toEqualTypeOf<AiPoolList>();
    expectTypeOf<z.infer<typeof claudeAccountAssignmentSchema>>().toEqualTypeOf<ClaudeAccountAssignment>();
    expectTypeOf<z.infer<typeof claudeDefaultAccountSchema>>().toEqualTypeOf<ClaudeDefaultAccount>();
    expectTypeOf<z.infer<typeof claudeLaunchPlaceSchema>>().toEqualTypeOf<ClaudeLaunchPlace>();
    expectTypeOf<z.infer<typeof claudeSignInStateSchema>>().toEqualTypeOf<ClaudeSignInState>();
    expectTypeOf<z.infer<typeof setClaudeSessionsRequestSchema>>().toEqualTypeOf<SetClaudeSessionsRequest>();
    expectTypeOf<z.infer<typeof aiBilledToSchema>>().toEqualTypeOf<AiBilledTo>();
    expectTypeOf<z.infer<typeof ledgerRowSchema>>().toEqualTypeOf<LedgerRow>();
    expectTypeOf<z.infer<typeof ledgerPageSchema>>().toEqualTypeOf<LedgerPage>();
    expectTypeOf<z.infer<typeof accountReportSchema>>().toEqualTypeOf<AccountReport>();
    expectTypeOf<z.infer<typeof catalogueModelSchema>>().toEqualTypeOf<CatalogueModel>();
    expectTypeOf<z.infer<typeof modelCatalogueSchema>>().toEqualTypeOf<ModelCatalogue>();
    expectTypeOf<z.infer<typeof modelChainSchema>>().toEqualTypeOf<ModelChain>();
    expectTypeOf<z.infer<typeof modelChainListSchema>>().toEqualTypeOf<ModelChainList>();
    expectTypeOf<z.infer<typeof modelLadderSchema>>().toEqualTypeOf<ModelLadder>();
    expectTypeOf<z.infer<typeof setModelLadderRequestSchema>>().toEqualTypeOf<SetModelLadderRequest>();
    expectTypeOf<z.infer<typeof modelBestPracticesSchema>>().toEqualTypeOf<ModelBestPractices>();
    expectTypeOf<z.infer<typeof setModelBestPracticesRequestSchema>>().toEqualTypeOf<SetModelBestPracticesRequest>();
    expectTypeOf<z.infer<typeof routingModeViewSchema>>().toEqualTypeOf<RoutingModeView>();
    expectTypeOf<z.infer<typeof setRoutingModeRequestSchema>>().toEqualTypeOf<SetRoutingModeRequest>();
    expectTypeOf<z.infer<typeof setModelChainRequestSchema>>().toEqualTypeOf<SetModelChainRequest>();
  });
});
