/**
 * Composes one person's brief for a window (system scope: it reads across the person's organisations, always with
 * their user id named, never anyone else's): the turns that finished or failed, the inbox items still open, and the
 * ledger's cost. Pure reads; nothing is written here.
 */
import type { Kysely } from 'kysely';
import type { BriefCost, BriefEntry } from '../../../src/api/contract/attention-inbox.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AttentionTables } from '../attention/repo.ts';
import type { LedgerTables } from '../ledger/repo.ts';
import type { SessionTables } from '../sessions/store.ts';
import type { BriefContent } from './repo.ts';
import { MAX_ENTRIES, type BriefRules } from './rules.ts';

type Handle = Kysely<CoreTables & SessionTables & AttentionTables & LedgerTables>;

export async function composeBrief(
  db: Kysely<CoreTables>,
  userId: string,
  window: { readonly from: Date; readonly to: Date },
  rules: BriefRules,
): Promise<BriefContent> {
  const handle: Handle = db.$extendTables<SessionTables & AttentionTables & LedgerTables>();
  const turns = await handle
    .selectFrom('agent_turns as t')
    .innerJoin('agent_sessions as s', 's.id', 't.session_id')
    .select([
      't.status as status',
      't.updated_at as at',
      's.id as session_id',
      's.title as title',
      's.project_id as project_id',
    ])
    .where('t.user_id', '=', userId)
    .where('t.status', 'in', ['done', 'failed', 'interrupted'])
    .where('t.rewound_at', 'is', null)
    .where('s.parent_id', 'is', null)
    .where('t.updated_at', '>=', window.from)
    .where('t.updated_at', '<', window.to)
    .orderBy('t.updated_at', 'desc')
    .limit(500)
    .execute();
  const entryOf = (row: (typeof turns)[number]): BriefEntry => ({
    title: row.title === '' ? 'A session' : row.title,
    projectId: row.project_id,
    sessionId: row.session_id,
    at: row.at.toISOString(),
  });
  const finished = turns.filter((row) => row.status === 'done').map(entryOf);
  const failed = turns.filter((row) => row.status !== 'done').map(entryOf);

  const open = await handle
    .selectFrom('attention_items')
    .select(['title', 'project_id', 'source', 'created_at'])
    .where('user_id', '=', userId)
    .where('status', '=', 'open')
    .orderBy('created_at', 'desc')
    .limit(MAX_ENTRIES)
    .execute();
  const waiting: BriefEntry[] = open.map((row) => ({
    title: row.title,
    projectId: row.project_id,
    sessionId: row.source.kind === 'session' ? row.source.sessionId : null,
    at: row.created_at.toISOString(),
  }));

  const spent = await handle
    .selectFrom('ai_ledger')
    .select(['cost_usd', 'outcome'])
    .where('user_id', '=', userId)
    .where('created_at', '>=', window.from)
    .where('created_at', '<', window.to)
    .limit(100_000)
    .execute();
  const priced = spent.filter((row) => row.cost_usd !== null);
  const cost: BriefCost = rules.costFromLedger
    ? {
        usd: Math.round(priced.reduce((sum, row) => sum + Number(row.cost_usd), 0) * 1_000_000) / 1_000_000,
        calls: spent.length,
        // A call with no price is counted and said, never summed as zero.
        unpricedCalls: spent.filter((row) => row.cost_usd === null && row.outcome === 'ok').length,
      }
    : { usd: 0, calls: 0, unpricedCalls: 0 };

  const quiet = finished.length + failed.length + waiting.length === 0 && cost.calls === 0;
  return {
    finished: finished.slice(0, MAX_ENTRIES),
    failed: failed.slice(0, MAX_ENTRIES),
    waiting,
    cost,
    quiet: rules.saysQuiet ? quiet : false,
  };
}

/** One line for the notification: what the morning holds. */
export function briefLine(content: BriefContent): string {
  if (content.quiet) return 'A quiet night: nothing finished, failed or waits on you.';
  const parts = [
    `${String(content.finished.length)} finished`,
    `${String(content.failed.length)} failed`,
    `${String(content.waiting.length)} waiting on you`,
    `$${content.cost.usd.toFixed(2)} spent`,
  ];
  return parts.join(', ');
}
