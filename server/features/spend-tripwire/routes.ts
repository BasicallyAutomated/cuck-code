/**
 * The tripwire's endpoints (src/api/contract/supervisor-status.ts): anyone in the organisation reads whether its
 * agents are paused and each rule's window now; changing the settings and resuming the organisation need
 * `org.manage`. Saving the old rule's settings (factor, floor, window, baseline) turns the old rule on (`relative`).
 */
import type { SpendTripwireEvent, SpendTripwireStatus } from '../../../src/api/contract/index.ts';
import {
  spendTripwireStatusSchema,
  updateSpendTripwireRequestSchema,
} from '../../../src/api/worker/http/supervisor-status.ts';
import { can, requirePermission, type Principal } from '../../core/auth/principal.ts';
import { validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { inGrace, lastResumeOf, ratesFor, ruleSpends, settingsFor } from './rate.ts';
import { jsonOf, tripwireDb, type TripRow } from './repo.ts';
import { openTrip, resumeOrganisation } from './service.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;

export function tripEvent(row: TripRow): SpendTripwireEvent {
  return {
    type: 'spend_tripwire.paused',
    id: row.id,
    scope: { kind: 'organization', orgId: row.org_id },
    rateUsdPerHour: Number(row.rate_usd_per_hour),
    baselineUsdPerHour: Number(row.baseline_usd_per_hour),
    factor: Number(row.factor),
    windowMs: row.window_ms,
    pausedRuns: row.paused_runs,
    at: row.tripped_at.toISOString(),
    rule: row.rule === null ? null : jsonOf(row.rule),
    billedUsd: Number(row.billed_usd ?? 0),
    equivalentUsd: Number(row.equivalent_usd ?? 0),
    contributors: jsonOf(row.contributors),
    stoppedTurns: jsonOf(row.stopped_turns),
  };
}

const cents = (usd: number): number => Math.round(usd * 100) / 100;

const orgOf = (principal: Principal): string => {
  if (principal.org === null) throw validation('Pick an organisation first.');
  return principal.org.id;
};

export async function tripwireStatus(services: AppServices, principal: Principal): Promise<SpendTripwireStatus> {
  const orgId = orgOf(principal);
  const settings = await settingsFor(services, orgId);
  const rates = await ratesFor(services, orgId, settings);
  const trip = await openTrip(services, orgId);
  const resume = await lastResumeOf(services, orgId);
  const rules = await ruleSpends(services, orgId, settings.rules, resume);
  return {
    state: !settings.enabled ? 'off' : trip === null ? 'armed' : 'tripped',
    trip: trip === null ? null : tripEvent(trip),
    rateUsdPerHour: Math.round(rates.rateUsdPerHour * 100) / 100,
    baselineUsdPerHour: Math.round(rates.baselineUsdPerHour * 100) / 100,
    settings: {
      enabled: settings.enabled,
      factor: settings.factor,
      floorUsdPerHour: settings.floorUsdPerHour,
      windowMinutes: Math.round(settings.windowMs / MINUTE),
      baselineHours: Math.round(settings.baselineMs / HOUR),
    },
    rules: rules.map((rule) => ({
      ...rule,
      billedUsd: cents(rule.billedUsd),
      equivalentUsd: cents(rule.equivalentUsd),
    })),
    resumeGraceMinutes: settings.resumeGraceMinutes,
    graceUntil: inGrace(services, resume) ? (resume?.graceUntil?.toISOString() ?? null) : null,
    relative: settings.relative,
    canManage: can(principal, 'org.manage'),
  };
}

export function tripwireRoutes(routes: Routes, services: AppServices): void {
  // The status and the resume read and write through the system handle. On SQLite (L.6) that handle IS the one
  // connection, so the request holds no transaction of its own.
  const db = 'system' as const;
  routes.add('getSpendTripwire', { response: spendTripwireStatusSchema, db }, ({ ctx }) =>
    tripwireStatus(services, signedIn(ctx)),
  );
  routes.add(
    'updateSpendTripwire',
    {
      body: updateSpendTripwireRequestSchema,
      response: spendTripwireStatusSchema,
      db,
    },
    async ({ body, ctx }) => {
      const principal = signedIn(ctx);
      requirePermission(principal, 'org.manage');
      const orgId = orgOf(principal);
      const current = await settingsFor(services, orgId);
      if (body.rules !== undefined && new Set(body.rules.map((rule) => rule.id)).size !== body.rules.length)
        throw validation('Each rule needs its own id.');
      const oldRule =
        body.factor !== undefined ||
        body.floorUsdPerHour !== undefined ||
        body.windowMinutes !== undefined ||
        body.baselineHours !== undefined;
      const values = {
        enabled: body.enabled ?? current.enabled,
        factor: body.factor ?? current.factor,
        floor_usd_per_hour: body.floorUsdPerHour ?? current.floorUsdPerHour,
        window_ms: body.windowMinutes === undefined ? current.windowMs : body.windowMinutes * MINUTE,
        baseline_ms: body.baselineHours === undefined ? current.baselineMs : body.baselineHours * HOUR,
        ...(body.rules === undefined ? {} : { rules: JSON.stringify(body.rules) }),
        resume_grace_minutes: body.resumeGraceMinutes ?? current.resumeGraceMinutes,
        relative: body.relative ?? (oldRule || current.relative),
        updated_by: principal.userId,
        updated_at: services.now(),
      };
      await tripwireDb(ctx.db)
        .insertInto('spend_tripwire_settings')
        .values({ org_id: orgId, ...values })
        .onConflict((conflict) => conflict.column('org_id').doUpdateSet(values))
        .execute();
      return tripwireStatus(services, principal);
    },
  );
  routes.add('resumeSpendTripwire', { response: spendTripwireStatusSchema, db }, async ({ ctx }) => {
    const principal = signedIn(ctx);
    requirePermission(principal, 'org.manage');
    const resumed = await resumeOrganisation(services, orgOf(principal), principal.userId);
    services.log.info({ orgId: orgOf(principal), resumed }, 'spend-tripwire: resumed by an admin');
    return tripwireStatus(services, principal);
  });
}
