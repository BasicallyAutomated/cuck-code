/**
 * The AI ledger module (src/api/contract/ledger.ts): the rows, their CSV export and the per-account report, and the
 * Spending tab's report (src/api/contract/spend.ts › getSpendReport, ./report.ts). Writing a row is the billing
 * router's job. The spend limits' endpoints are server/features/spend-limits'.
 */
import {
  accountReportSchema,
  ledgerExportQuerySchema,
  ledgerPageSchema,
  ledgerQuerySchema,
} from '../../../src/api/worker/http/ledger.ts';
import { spendReportQuerySchema, spendReportSchema } from '../../../src/api/worker/http/spend.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { actorOf, envOf } from '../accounts/context.ts';
import { spendReport } from './report.ts';
import { accountReport, exportLedger, listLedger } from './service.ts';

/** An export reads every matching call: a few a minute per client. */
const EXPORTS = { limit: 20, windowSeconds: 60 } as const;

export const ledgerModule = defineModule({
  id: 'ledger',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('listAiLedger', { query: ledgerQuerySchema, response: ledgerPageSchema }, ({ query, ctx }) =>
      listLedger(envOf(ctx, services), actorOf(signedIn(ctx)), query),
    );
    routes.add('getAiAccountReport', { response: accountReportSchema }, ({ ctx }) =>
      accountReport(envOf(ctx, services), actorOf(signedIn(ctx))),
    );
    routes.bytes(
      'exportAiLedger',
      { query: ledgerExportQuerySchema, rateLimit: { bucket: 'ai-ledger.export', ...EXPORTS } },
      ({ query, ctx }) => exportLedger(envOf(ctx, services), actorOf(signedIn(ctx)), query),
    );
    routes.add('getSpendReport', { query: spendReportQuerySchema, response: spendReportSchema }, ({ query, ctx }) =>
      spendReport(ctx.db, actorOf(signedIn(ctx)), query),
    );
  },
});
