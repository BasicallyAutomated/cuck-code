/**
 * Cost reports (A4b.11, A4b.12): read-only over the ledger and the fleet's job history; no tables of their own in
 * The old hosted build (local mode brings the fleet-minute tables the quotas module creates there: ./migrations).
 *
 *   getCostReport   cost per feature for a month: each feature's sessions, dollars and machine time (./costs.ts)
 *   getTierReport   spend and success per tier and role for a month; untiered rows named (./tiers.ts)
 *
 * The rows are read on the system handle with the organisation named explicitly: a manager's report spans other
 * people's sessions, which row-level security keeps to their own person. After quotas in the old hosted build; in local mode
 * (L.7) the routes open no request transaction (`db: 'system'`): SQLite has one connection, and these reads use it.
 *
 * Removing it: delete this folder and its line in server/features/index.ts.
 */
import {
  costReportQuerySchema,
  costReportSchema,
  periodQuerySchema,
  tierReportSchema,
} from '../../../src/api/worker/http/governance.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { costReport } from './costs.ts';
import { tierReport } from './tiers.ts';

export const costReportsModule = defineModule({
  id: 'cost-reports',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, app) {
    // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
    // never wait behind it (L.7).
    const local = { db: 'system' } as const;
    routes.add(
      'getCostReport',
      { ...local, query: costReportQuerySchema, response: costReportSchema, db: 'system' },
      ({ query, ctx }) => costReport(app.db, signedIn(ctx), query, app.now()),
    );
    routes.add(
      'getTierReport',
      { ...local, query: periodQuerySchema, response: tierReportSchema, db: 'system' },
      ({ query, ctx }) => tierReport(app.db, signedIn(ctx), query, app.now()),
    );
  },
});
