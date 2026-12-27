/**
 * The server's file-state ledger (round two, HORIZON, A5.46): the runtime's `FileStatePort` over the
 * `code_file_state` table (./migrations/0002_file_state.sql), so a session's ledger outlives the turn's runtime and
 * the process. The entries are the runtime's own (packages/agent-runtime/src/journal/file-state.ts); this file only
 * stores and reads them back, in the session's person's tenant transaction.
 *
 *   record(event)                one finished step's entries, appended (a failure is the loop's to ignore)
 *   snapshot(sessionId)          the session's ledger, folded and bounded
 *   previous(projectId, except)  the newest OTHER session's ledger in the project (a new session's starting context)
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { boundLedger, fileStateEntriesOf, foldFileState } from '@cuckcode/agent-runtime';
import type { FileStateEntry, FileStatePort } from '@cuckcode/agent-runtime/quality';
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { acceptanceDb, dateOf, type AcceptanceDb } from './repo.ts';

export interface ServerFileState extends FileStatePort {
  /** One session's ledger in one project (a Claude Code run's shared id is kept apart per project). */
  of(sessionId: string, projectId: string): Promise<readonly FileStateEntry[]>;
  /** The newest other session's ledger in `projectId` (none: empty), with its session id. */
  previous(
    projectId: string,
    except: string,
  ): Promise<{ readonly sessionId: string; readonly entries: readonly FileStateEntry[] } | null>;
}

/** The ledger rows of one session (in one project, when named: a Claude Code run's id is shared), folded. */
export async function ledgerOf(
  db: AcceptanceDb,
  orgId: string,
  sessionId: string,
  projectId: string | null = null,
): Promise<readonly FileStateEntry[]> {
  let query = db
    .selectFrom('code_file_state')
    .select(['path', 'op', 'why', 'turn_id'])
    .where('org_id', '=', orgId)
    .where('session_id', '=', sessionId);
  if (projectId !== null) query = query.where('project_id', '=', projectId);
  const rows = await query.orderBy('seq').execute();
  return boundLedger(
    foldFileState(rows.map((row) => ({ path: row.path, op: row.op, why: row.why, turnId: row.turn_id }))),
  );
}

/** The ledger over `db` for one organisation (a test's or a route's handle; `dbFileState` opens its own). */
export function fileStateOver(
  run: <T>(work: (db: AcceptanceDb) => Promise<T>) => Promise<T>,
  orgId: string,
  now: () => Date,
): ServerFileState {
  // Per session: the paths it already holds and its last seq, read once, then kept (a step costs one insert).
  const sessions = new Map<string, { readonly known: Set<string>; seq: number }>();
  const stateOf = async (db: AcceptanceDb, sessionId: string) => {
    const kept = sessions.get(sessionId);
    if (kept !== undefined) return kept;
    const seen = await db
      .selectFrom('code_file_state')
      .select(['path', sql<number | string | null>`max(seq)`.as('last')])
      .where('org_id', '=', orgId)
      .where('session_id', '=', sessionId)
      .groupBy('path')
      .execute();
    const state = {
      known: new Set(seen.map((row) => row.path)),
      seq: seen.reduce((top, row) => Math.max(top, Number(row.last ?? 0)), 0),
    };
    sessions.set(sessionId, state);
    if (sessions.size > 500) {
      const oldest = sessions.keys().next().value;
      if (oldest !== undefined) sessions.delete(oldest);
    }
    return state;
  };
  return {
    record: (event) =>
      run(async (db) => {
        const state = await stateOf(db, event.session.id);
        const entries = fileStateEntriesOf(event, (path) => state.known.has(path));
        if (entries.length === 0) return;
        for (const entry of entries) state.known.add(entry.path);
        let seq = state.seq;
        state.seq += entries.length;
        const at = now();
        await db
          .insertInto('code_file_state')
          .values(
            entries.map((entry) => ({
              id: randomUUID(),
              org_id: orgId,
              project_id: event.session.projectId,
              session_id: event.session.id,
              turn_id: entry.turnId,
              path: entry.path.slice(0, 1_000),
              op: entry.op,
              why: entry.why,
              seq: (seq += 1),
              at,
            })),
          )
          .execute();
      }),
    snapshot: (sessionId) => run((db) => ledgerOf(db, orgId, sessionId)),
    of: (sessionId, projectId) => run((db) => ledgerOf(db, orgId, sessionId, projectId)),
    previous: (projectId, except) =>
      run(async (db) => {
        const newest = await db
          .selectFrom('code_file_state')
          .select(['session_id', sql<Date | string>`max(at)`.as('at')])
          .where('org_id', '=', orgId)
          .where('project_id', '=', projectId)
          .where('session_id', '!=', except)
          .groupBy('session_id')
          .execute();
        const last = newest.sort((a, b) => dateOf(b.at).getTime() - dateOf(a.at).getTime())[0];
        if (last === undefined) return null;
        return { sessionId: last.session_id, entries: await ledgerOf(db, orgId, last.session_id) };
      }),
  };
}

/** `principal`'s ledger, each call in its own tenant transaction; null without an organisation. */
export function dbFileState(services: AppServices, principal: Principal): ServerFileState | null {
  const orgId = principal.org?.id;
  if (orgId === undefined) return null;
  const run = <T>(work: (db: AcceptanceDb) => Promise<T>): Promise<T> =>
    withTenant(services.db, { userId: principal.userId, orgId }, (db: Kysely<CoreTables>) => work(acceptanceDb(db)));
  return fileStateOver(run, orgId, services.now);
}
