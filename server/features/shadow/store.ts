/**
 * Shadow mode's database store (A5.11, both dialects): the pure service's `ShadowStore` (./shadow.ts) over
 * `automation_shadow` and `automation_shadow_events`, through `db` as `userId` (the gate in system scope, a route
 * through the person's own transaction).
 */
import type { ColumnType, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { TriggersTables } from '../triggers/repo.ts';
import type { Effect, ShadowAutomation, ShadowStore } from './shadow.ts';

type Json<T> = ColumnType<T | string, string, string>;
type NullableJson<T> = ColumnType<T | string | null, string | null, string | null>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type ShadowTables = {
  automation_shadow: {
    trigger_id: string;
    user_id: string;
    mode: 'shadow' | 'live';
    promoted_by: string | null;
    promoted_at: Date | null;
    created_at: Date;
  };
  automation_shadow_events: {
    trigger_id: string;
    user_id: string;
    event_key: string;
    would_have: Json<readonly Effect[]>;
    actual: NullableJson<readonly Effect[]>;
    created_at: Date;
    updated_at: Date;
  };
};

export type ShadowDb = Kysely<CoreTables & ShadowTables & TriggersTables>;
export const shadowDb = (db: Kysely<CoreTables>): ShadowDb => db.$extendTables<ShadowTables & TriggersTables>();

const parsed = <T>(value: T | string): T => (typeof value === 'string' ? (JSON.parse(value) as T) : value);

export function dbShadowStore(db: Kysely<CoreTables>, userId: string, now: () => Date): ShadowStore {
  const tables = shadowDb(db);
  return {
    async get(id) {
      const row = await tables
        .selectFrom('automation_shadow as s')
        .innerJoin('automation_triggers as t', 't.id', 's.trigger_id')
        .select(['s.trigger_id', 's.mode', 's.promoted_by', 's.promoted_at', 's.created_at', 't.project_id'])
        .where('s.trigger_id', '=', id)
        .where('s.user_id', '=', userId)
        .executeTakeFirst();
      if (row === undefined) return null;
      return {
        id: row.trigger_id,
        projectId: row.project_id,
        mode: row.mode,
        createdAt: row.created_at.getTime(),
        promotedBy: row.promoted_by,
        promotedAt: row.promoted_at?.getTime() ?? null,
      } satisfies ShadowAutomation;
    },
    async put(automation) {
      const values = {
        mode: automation.mode,
        promoted_by: automation.promotedBy,
        promoted_at: automation.promotedAt === null ? null : new Date(automation.promotedAt),
      };
      await tables
        .insertInto('automation_shadow')
        .values({ trigger_id: automation.id, user_id: userId, created_at: new Date(automation.createdAt), ...values })
        .onConflict((conflict) => conflict.column('trigger_id').doUpdateSet(values))
        .execute();
    },
    async observe(id, eventKey, part) {
      const at = now();
      const existing = await tables
        .selectFrom('automation_shadow_events')
        .select(['event_key'])
        .where('trigger_id', '=', id)
        .where('event_key', '=', eventKey)
        .where('user_id', '=', userId)
        .executeTakeFirst();
      if (existing === undefined) {
        await tables
          .insertInto('automation_shadow_events')
          .values({
            trigger_id: id,
            user_id: userId,
            event_key: eventKey,
            would_have: JSON.stringify(part.wouldHave ?? []),
            actual: part.actual === undefined ? null : JSON.stringify(part.actual),
            created_at: at,
            updated_at: at,
          })
          .execute();
        return;
      }
      await tables
        .updateTable('automation_shadow_events')
        .set({
          ...(part.wouldHave === undefined ? {} : { would_have: JSON.stringify(part.wouldHave) }),
          ...(part.actual === undefined ? {} : { actual: JSON.stringify(part.actual) }),
          updated_at: at,
        })
        .where('trigger_id', '=', id)
        .where('event_key', '=', eventKey)
        .where('user_id', '=', userId)
        .execute();
    },
    async observations(id) {
      const rows = await tables
        .selectFrom('automation_shadow_events')
        .selectAll()
        .where('trigger_id', '=', id)
        .where('user_id', '=', userId)
        .orderBy('created_at')
        .orderBy('event_key')
        .execute();
      return rows.map((row) => ({
        eventKey: row.event_key,
        wouldHave: parsed(row.would_have),
        actual: row.actual === null ? null : parsed(row.actual),
      }));
    },
  };
}
