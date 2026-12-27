/**
 * AI spend (src/api/contract/spend.ts) and the ledger's new fields: each HTTP schema infers exactly its contract
 * interface, every mock variant parses against its schema, and the sample data holds what the Spending tab needs to
 * show (an unpriced-only group, a subscription account that is not billed, a reached limit a session is parked on).
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import {
  defaultActionFor,
  SPEND_NONE_KEY,
  type LedgerExportQuery,
  type LedgerQuery,
  type LedgerRow,
  type SpendLimit,
  type SpendLimitInput,
  type SpendLimitList,
  type SpendLimitPark,
  type SpendLimitPatch,
  type SpendReport,
  type SpendReportQuery,
  type SpendTotals,
} from '../../../src/api/contract/index.ts';
import { ledgerExportQuerySchema, ledgerQuerySchema, ledgerRowSchema } from '../../../src/api/worker/http/ledger.ts';
import {
  spendLimitInputSchema,
  spendLimitListSchema,
  spendLimitParkSchema,
  spendLimitPatchSchema,
  spendLimitSchema,
  spendReportQuerySchema,
  spendReportSchema,
  spendTotalsSchema,
} from '../../../src/api/worker/http/spend.ts';
import { apiErrorSchema } from '../../../src/api/worker/schemas.ts';
import { createLedgerMocks } from '../../../src/mocks/ledger.mock.ts';
import { createSpendMocks, SPEND_MOCK_DEFAULT_QUERY, spendMockReport } from '../../../src/mocks/spend.mock.ts';

describe('spend schemas', () => {
  it('infer the contract types', () => {
    expectTypeOf<z.infer<typeof spendTotalsSchema>>().toEqualTypeOf<SpendTotals>();
    expectTypeOf<z.infer<typeof spendReportSchema>>().toEqualTypeOf<SpendReport>();
    expectTypeOf<z.infer<typeof spendReportQuerySchema>>().toEqualTypeOf<SpendReportQuery>();
    expectTypeOf<z.infer<typeof spendLimitSchema>>().toEqualTypeOf<SpendLimit>();
    expectTypeOf<z.infer<typeof spendLimitListSchema>>().toEqualTypeOf<SpendLimitList>();
    expectTypeOf<z.infer<typeof spendLimitInputSchema>>().toEqualTypeOf<SpendLimitInput>();
    expectTypeOf<z.infer<typeof spendLimitPatchSchema>>().toEqualTypeOf<SpendLimitPatch>();
    expectTypeOf<z.infer<typeof spendLimitParkSchema>>().toEqualTypeOf<SpendLimitPark>();
    expectTypeOf<z.infer<typeof ledgerRowSchema>>().toEqualTypeOf<LedgerRow>();
    expectTypeOf<z.output<typeof ledgerQuerySchema>>().toEqualTypeOf<LedgerQuery>();
    expectTypeOf<z.output<typeof ledgerExportQuerySchema>>().toEqualTypeOf<LedgerExportQuery>();
  });

  it('every mock variant parses against its schema', () => {
    const spend = createSpendMocks();
    expect(spendReportSchema.parse(spend.getSpendReport.populated)).toEqual(spend.getSpendReport.populated);
    expect(spendReportSchema.parse(spend.getSpendReport.empty)).toEqual(spend.getSpendReport.empty);
    expect(spendLimitListSchema.parse(spend.listSpendLimits.populated)).toEqual(spend.listSpendLimits.populated);
    expect(spendLimitListSchema.parse(spend.listSpendLimits.empty)).toEqual(spend.listSpendLimits.empty);
    for (const variant of [spend.createSpendLimit, spend.updateSpendLimit, spend.resumeSpendLimit])
      expect(spendLimitSchema.parse(variant.success)).toEqual(variant.success);
    expect(spendLimitParkSchema.parse(spend.getSpendParked.populated)).toEqual(spend.getSpendParked.populated);
    for (const variant of [spend.getSpendReport, spend.listSpendLimits, spend.getSpendParked, spend.deleteSpendLimit])
      expect(apiErrorSchema.parse(variant.error)).toEqual(variant.error);
    for (const row of createLedgerMocks().listAiLedger.populated.rows) expect(ledgerRowSchema.parse(row)).toEqual(row);
  });

  it('refuses a period that runs backwards or is too long for its bucket, a bad zone, and a limit with two amounts', () => {
    const base = { ...SPEND_MOCK_DEFAULT_QUERY };
    expect(spendReportQuerySchema.safeParse(base).success).toBe(true);
    expect(spendReportQuerySchema.safeParse({ ...base, to: base.from }).success).toBe(false);
    expect(spendReportQuerySchema.safeParse({ ...base, tz: 'Mars/Olympus' }).success).toBe(false);
    expect(
      spendReportQuerySchema.safeParse({
        ...base,
        bucket: 'hour',
        from: '2026-01-01T00:00:00Z',
        to: '2026-03-01T00:00:00Z',
      }).success,
    ).toBe(false);
    const limit = { scopeKind: 'project', scopeId: 'p', window: 'week' };
    expect(spendLimitInputSchema.safeParse({ ...limit, amountUsd: 5 }).success).toBe(true);
    expect(spendLimitInputSchema.safeParse({ ...limit, amountUsd: 5, amountTokens: 9 }).success).toBe(false);
    expect(spendLimitInputSchema.safeParse({ ...limit }).success).toBe(false);
    expect(spendLimitInputSchema.safeParse({ ...limit, scopeKind: 'app', amountUsd: 5 }).success).toBe(false);
    expect(
      spendLimitInputSchema.safeParse({ ...limit, scopeKind: 'system', scopeId: 'nope', amountUsd: 5 }).success,
    ).toBe(false);
    expect(spendLimitPatchSchema.safeParse({ amountUsd: null, amountTokens: 1000 }).success).toBe(true);
    expect(spendLimitPatchSchema.safeParse({ amountUsd: null }).success).toBe(false);
  });

  it('names the default action of each scope as the design table does', () => {
    expect(defaultActionFor('project', 'cc-project-web')).toBe('stop');
    expect(defaultActionFor('system', 'auto-reviewer')).toBe('downgrade');
    expect(defaultActionFor('system', 'router')).toBe('downgrade');
    expect(defaultActionFor('system', 'claude-code')).toBe('warn');
    expect(defaultActionFor('system', 'coding-agent')).toBe('stop');
    expect(defaultActionFor('model', 'anthropic/claude-haiku-5-5')).toBe('downgrade');
  });
});

describe('the sample spend', () => {
  const month = { ...SPEND_MOCK_DEFAULT_QUERY, from: '2026-08-31T00:00:00.000Z' };

  it('has an unpriced-only model (null, never 0) and a subscription account that is not billed', () => {
    const byModel = spendMockReport({ ...month, groupBy: 'model' });
    const glm = byModel.groups.find((group) => group.key === 'fireworks/glm-5p3');
    expect(glm?.totals.costUsd).toBeNull();
    expect(glm?.totals.unpricedCalls).toBeGreaterThan(0);
    const byAccount = spendMockReport({ ...month, groupBy: 'account' });
    const claude = byAccount.groups.find((group) => group.key === 'ai-account-claude');
    expect(claude?.billed).toBe('no');
    expect(claude?.totals.costUsd).toBeNull();
    expect(claude?.totals.equivalentUsd).toBeGreaterThan(0);
  });

  it('shows older router calls apart from the router, and chat outside every project', () => {
    const bySystem = spendMockReport({ ...month, groupBy: 'system' });
    const keys = bySystem.groups.map((group) => group.key);
    expect(keys).toEqual(expect.arrayContaining(['router', 'router-legacy', 'coding-agent', 'other:coding']));
    const byProject = spendMockReport({ ...month, groupBy: 'project', system: 'chat' });
    expect(byProject.groups.map((group) => group.key)).toEqual([SPEND_NONE_KEY]);
  });
});
