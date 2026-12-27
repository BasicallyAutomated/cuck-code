/**
 * The spend limits (the Spending tab; src/api/contract/spend.ts; docs/architecture/governance.md § Spend limits): a
 * dollar or token amount per app, project, system or model and per day, week or month, and what 100% does.
 *
 *   listSpendLimits        every limit with its progress, the folded account budgets and AI-policy ceiling with them
 *   createSpendLimit       a new limit (an account's budget, the app's monthly ceiling, or a row of its own)
 *   updateSpendLimit       its amount, unit, window, action, warning share, equivalent switch, on/off
 *   deleteSpendLimit       removes it (a folded one: the budget or the ceiling is cleared)
 *   resumeSpendLimit       lets work through a reached limit until its window resets
 *   getSpendParked         the limit a session's work is parked on, or null
 *
 * Where limits are checked: ./check.ts › checkSpend, from the billing router before a call is sent
 * (../accounts/billing.ts), the knowledge indexer (../knowledge-bases/rerank/spend.ts) and an outside engine's start
 * (../engines/run.ts). Each warning is sent once per window, as an in-app notification to the person whose work
 * crossed it.
 */
import {
  spendLimitDeletedSchema,
  spendLimitInputSchema,
  spendLimitListSchema,
  spendLimitParkSchema,
  spendLimitPatchSchema,
  spendLimitSchema,
  spendParkedQuerySchema,
} from '../../../src/api/worker/http/spend.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { sealingKey } from '../accounts/context.ts';
import { setSpendNotifier } from './check.ts';
import {
  createLimit,
  deleteLimit,
  listLimits,
  parkedOn,
  resumeLimit,
  updateLimit,
  type SpendLimitsEnv,
} from './service.ts';

/** Changing limits: a person editing a page, never a loop. */
const WRITES = { bucket: 'spend-limits.write', limit: 300, windowSeconds: 3600 } as const;

export const spendLimitsEnv = (ctx: Pick<HandlerContext, 'db'>, services: AppServices): SpendLimitsEnv => ({
  db: ctx.db,
  key: sealingKey(services),
  now: services.now,
  governance: moduleRuns(services, 'governance'),
});

export const spendLimitsModule = defineModule({
  id: 'spend-limits',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    const env = (ctx: Pick<HandlerContext, 'db'>) => spendLimitsEnv(ctx, services);
    routes.add('listSpendLimits', { response: spendLimitListSchema }, ({ ctx }) => listLimits(env(ctx), signedIn(ctx)));
    routes.add(
      'createSpendLimit',
      { body: spendLimitInputSchema, response: spendLimitSchema, idempotent: false, rateLimit: WRITES },
      ({ body, ctx }) => createLimit(env(ctx), signedIn(ctx), body),
    );
    routes.add(
      'updateSpendLimit',
      { body: spendLimitPatchSchema, response: spendLimitSchema, idempotent: false, rateLimit: WRITES },
      ({ path, body, ctx }) => updateLimit(env(ctx), signedIn(ctx), path.limitId, body),
    );
    routes.add('deleteSpendLimit', { response: spendLimitDeletedSchema, rateLimit: WRITES }, ({ path, ctx }) =>
      deleteLimit(env(ctx), signedIn(ctx), path.limitId),
    );
    routes.add('resumeSpendLimit', { response: spendLimitSchema, rateLimit: WRITES }, ({ path, ctx }) =>
      resumeLimit(env(ctx), signedIn(ctx), path.limitId),
    );
    routes.add(
      'getSpendParked',
      { query: spendParkedQuerySchema, response: spendLimitParkSchema.nullable() },
      ({ query, ctx }) => parkedOn(env(ctx), signedIn(ctx), query.session),
    );
  },
  http(app, services) {
    // A warning or a reached limit is said once per window, in the person's notification center.
    const key = sealingKey(services);
    setSpendNotifier(key, (db, notice) => services.hooks.notify(db, { ...notice, kind: 'system' }));
    app.addHook('onClose', () => {
      setSpendNotifier(key, null);
      return Promise.resolve();
    });
  },
});
