/**
 * The schedule tools' port (A5.5; packages/agent-runtime/src/tools/schedule): `schedule_create`, `schedule_list` and
 * `schedule_cancel` for a session's person, each in its own transaction as them. A schedule a session makes runs in
 * that session's mode, held to Accept edits at most (an unattended run never bypasses its prompts), and every check
 * the routes make holds here too (./rows.ts). The sessions module passes it as the runtime's `schedules` port.
 */
import type { SchedulePort } from '@cuckcode/agent-runtime/tools';
import type { CodeScheduleMode } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { sessionFor } from '../sessions/service.ts';
import { hoursOf, schedulesDb } from './repo.ts';
import { createScheduleRow, removeSchedule } from './rows.ts';

const UNATTENDED: readonly CodeScheduleMode[] = ['plan', 'ask', 'acceptEdits'];

const describeHours = (hours: ReturnType<typeof hoursOf>): string | null =>
  hours === null ? null : `days ${hours.days.join(',')} ${String(hours.fromHour)}:00-${String(hours.toHour)}:00`;

export function schedulePortFor(services: AppServices, principal: Principal): SchedulePort {
  const scope = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return {
    async create(input, { sessionId, projectId }) {
      try {
        const session = await sessionFor(services, principal, sessionId);
        const mode = UNATTENDED.find((candidate) => candidate === session.mode) ?? 'acceptEdits';
        const row = await withTenant(services.db, scope, (db) =>
          createScheduleRow(services, db, principal, projectId, {
            kind: 'prompt',
            prompt: input.prompt,
            cron: input.cron,
            utcOffsetMinutes: input.utcOffsetMinutes,
            businessHours:
              input.businessDays === null || input.fromHour === null || input.toHour === null
                ? null
                : { days: input.businessDays, fromHour: input.fromHour, toHour: input.toHour },
            maxRuns: input.maxRuns,
            mode,
          }),
        );
        return { ok: true, id: row.id };
      } catch (error) {
        if (error instanceof HttpError) return { ok: false, reason: error.message };
        throw error;
      }
    },
    async list({ projectId }) {
      const rows = await withTenant(services.db, scope, (db) =>
        schedulesDb(db)
          .selectFrom('code_schedules')
          .selectAll()
          .where('project_id', '=', projectId)
          .where('user_id', '=', principal.userId)
          .orderBy('created_at')
          .execute(),
      );
      return rows.map((row) => ({
        id: row.id,
        prompt: row.prompt,
        cron: row.cron,
        businessHours: describeHours(hoursOf(row)),
        enabled: row.enabled,
        runs: row.runs,
        maxRuns: row.max_runs,
      }));
    },
    cancel: (id, { projectId }) => withTenant(services.db, scope, (db) => removeSchedule(db, principal, id, projectId)),
  };
}
