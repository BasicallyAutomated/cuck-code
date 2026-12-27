/**
 * The sessions tables (./migrations) and the server profile's `SessionStorePort` over them. Every query runs in a
 * row-level-security transaction for the session's person (`withTenant`), so a background turn that outlives its
 * request reads and writes exactly what that person could.
 */
import {
  ledgerFor,
  type AgentSession,
  type LedgerContext,
  type SessionStorePort,
  type SubagentSpec,
  type Turn,
} from '@cuckcode/agent-runtime';
import { sql, type ColumnType, type Kysely, type Selectable } from 'kysely';
import type { CodeCommandMode, CodeEffort } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { hintChatStrip } from './chat-strip-hints.ts';

/** What effort_level's check allows (low..max): "none" is low with thinking_off (./choice.ts). */
export type StoredEffort = Exclude<CodeEffort, 'none'>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type SessionTables = {
  agent_sessions: {
    id: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    profile: AgentSession['profile'];
    mode: AgentSession['mode'];
    title: string;
    parent_id: string | null;
    subagent: unknown;
    status: AgentSession['status'];
    ledger: unknown;
    task_id: string | null;
    created_at: Date;
    updated_at: Date;
    /** Where its tools run (./client-host.ts, migration 0004). Defaults to `server` on insert. */
    tool_host: ColumnType<'server' | 'client', 'server' | 'client' | undefined, 'server' | 'client'>;
    /** Where its turns run (./runs-on.ts, migration 0005): null here, else a paired peer's engine as JSON text. */
    runs_on: ColumnType<string | null, string | null | undefined, string | null>;
    /** 1 when the person made it a Claude Code session (migration 0009); 0 otherwise. */
    claude_code: ColumnType<number, number | undefined, number>;
    /** 1 (default): a Claude Code turn is handed what the session did without it (./claude-handoff.ts, migration 0010). */
    claude_carry: ColumnType<number, number | undefined, number>;
    /** Ultracode on its Claude Code runs (migration 0015): 1 on, 0 off (the default). */
    claude_ultracode: ColumnType<number, number | undefined, number>;
    /** The workflow that started it (./workflow-of.ts, migration 0006); null otherwise. Absent on insert. */
    workflow_id: ColumnType<string | null, string | null | undefined, string | null>;
    /**
     * The session's focus folder (migration 0007; CodeSession.focusPath): root-relative POSIX, null for the project
     * root. The start folder for instruction loading and the primary area for memory. Absent on insert.
     */
    focus_path: ColumnType<string | null, string | null | undefined, string | null>;
    /** The confirmed area holding the focus (code_project_areas.id, `areaForPath`); null when under none. */
    area_id: ColumnType<string | null, string | null | undefined, string | null>;
    /** `suggested` when the server suggested the focus (migration 0008, ./focus.ts); null when a person named it. */
    focus_source: ColumnType<'suggested' | null, 'suggested' | null | undefined, 'suggested' | null>;
    /** The model the person picked (migration 0011, ./choice.ts): a model id or `auto`; null for no pick. */
    model_id: ColumnType<string | null, string | null | undefined, string | null>;
    /** The effort the person picked before xhigh (migration 0011): unread since 0014, which copied it. */
    effort: ColumnType<string | null, string | null | undefined, string | null>;
    /** The effort the person picked (migration 0014, ./choice.ts); null for the defaults. */
    effort_level: ColumnType<StoredEffort | null, StoredEffort | null | undefined, StoredEffort | null>;
    /** Effort "none": stored as effort_level 'low' with this set (migration 0039, ./choice.ts › savedEffortOf). */
    thinking_off: ColumnType<boolean | number, boolean | undefined, boolean>;
    /** A chat with no project: the project it works in (migration 0040, ./projectless-runtime.ts); null: none. */
    working_project_id: ColumnType<string | null, string | null | undefined, string | null>;
    /** The Claude account the person picked for its Claude Code turns (migration 0021, ./choice.ts); null: the project's. */
    claude_account_id: ColumnType<string | null, string | null | undefined, string | null>;
    /** The chat's registered harness (migration 0022: `opencode`, `codex`); null: this app's agent or Claude Code. */
    harness: ColumnType<string | null, string | null | undefined, string | null>;
    /** When the person pinned it (migration 0012, ./pins.ts); null when it is not pinned. */
    pinned_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** How its commands run (migration 0013, ./limits.ts): sandbox, sandbox-net or free; null for the default. */
    commands: ColumnType<CodeCommandMode | null, CodeCommandMode | null | undefined, CodeCommandMode | null>;
    /** The machines turned off for it (migration 0013, ./limits.ts): a JSON array of machine ids. */
    machines_off: ColumnType<string, string | undefined, string>;
    /** Continue after a usage limit instead of waiting for the person (migration 0041). */
    auto_resume: ColumnType<boolean | number, boolean | undefined, boolean>;
    /** Try the next account in `account_cycle` when one is out of usage (migration 0041). */
    account_cycling: ColumnType<boolean | number, boolean | undefined, boolean>;
    /** The accounts to cycle through (migration 0041): a JSON array of account ids. */
    account_cycle: ColumnType<string, string | undefined, string>;
    /** Bumped when a new recovery supersedes an old one (migration 0041). */
    recovery_generation: ColumnType<number, number | undefined, number>;
    /** The supervisor protections this chat set (migration 0038, ../supervisor/protections.ts): a JSON object. */
    protections: ColumnType<string, string | undefined, string>;
    /** When its newest reply ended (migration 0020's triggers, ./chat-strip.ts); null before any. */
    activity_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** When the person last opened it (`markCodeSessionSeen`, ./chat-strip.ts); null: never since 0020. */
    seen_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** The custom assistant a Chat-tab chat was started with (migration 0030, ./turn-context.ts); null: none. */
    assistant_id: ColumnType<string | null, string | null | undefined, string | null>;
    /** The knowledge bases opening each reply (migration 0030, ./turn-context.ts): a JSON array of ids. */
    knowledge_base_ids: ColumnType<string | readonly string[], string | undefined, string>;
    /** False: its turns get no memory (migration 0030, ./turn-context.ts). */
    use_memory: ColumnType<boolean | number, boolean | undefined, boolean>;
    /** A temporary chat's session (migration 0030): no memory, set at its start. */
    temporary: ColumnType<boolean | number, boolean | undefined, boolean>;
    /** When the person archived it (migration 0034, ./lifecycle.ts); null when not. Status `closed` while set. */
    archived_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** When the person deleted it: in the Trash until purged (migration 0034, ./lifecycle.ts); null when not. */
    deleted_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** When a session in the Trash is purged (migration 0034, ./purge.ts); null outside the Trash. */
    purge_after: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** When it was last cleared (migration 0034, ./clear.ts); null: never. */
    cleared_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  };
  agent_turns: {
    id: string;
    session_id: string;
    user_id: string;
    status: Turn['status'];
    turn: unknown;
    started_at: Date;
    updated_at: Date;
    /** Set by a rewind (./rewind.ts): the turn left the conversation. Absent on insert. */
    rewound_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** The turn it followed when it started (`ROOT_TURN` for a first one; migration 0032, ./versions.ts). */
    parent_turn_id: ColumnType<string | null, string | null | undefined, string | null>;
    /** The rewind or version switch that took it out, with `rewound_at` (migration 0032, ./versions.ts). */
    left_by: ColumnType<string | null, string | null | undefined, string | null>;
    /** Set by a clear (./clear.ts, with `rewound_at`): out of every history, kept on screen behind the divider. */
    cleared_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  };
  /** A reply's thumbs (migration 0031, ./turn-feedback.ts): one per turn. */
  agent_turn_feedback: {
    turn_id: string;
    session_id: string;
    value: 'up' | 'down';
    reason: string | null;
    updated_at: Date;
  };
  agent_turn_events: {
    run_key: string;
    session_id: string;
    seq: number;
    user_id: string;
    event: string;
    created_at: Date;
  };
  agent_pending: {
    id: string;
    session_id: string;
    turn_id: string | null;
    user_id: string;
    kind: 'permission' | 'edit';
    part: unknown;
    status: 'pending' | 'decided';
    created_at: Date;
    decided_at: Date | null;
  };
  /** One pending usage recovery per chat (migration 0041), durable across restarts; `run_at` is ISO UTC text. */
  session_recoveries: {
    session_id: string;
    generation: number;
    state: 'waiting' | 'running';
    run_at: string;
    account_id: string | null;
    failed_turn_id: string;
  };
  /** Per-account hold for automation only (migration 0041): `resets_at` is ISO UTC text, null when unknown. */
  account_automation_holds: {
    account_id: string;
    resets_at: string | null;
    held_at: string;
  };
};

export type SessionsDb = Kysely<CoreTables & SessionTables>;

/** The `parent_turn_id` of a session's first turn: its versions are the other first turns (./versions.ts). */
export const ROOT_TURN = ':root';
export const sessionsDb = (db: Kysely<CoreTables>): SessionsDb => db.$extendTables<SessionTables>();

/** Whose sessions: the person, their organisation, and the task new sessions work on (A2.35's roll-up). */
export interface SessionOwner {
  readonly userId: string;
  readonly orgId: string | null;
}

type SessionRow = Selectable<SessionTables['agent_sessions']>;

/** A jsonb column as stored (pg answers objects; a text driver answers strings). */
const json = (value: unknown): unknown => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);

export function sessionOf(row: SessionRow): AgentSession {
  return {
    id: row.id,
    projectId: row.project_id,
    profile: row.profile,
    mode: row.mode,
    parentId: row.parent_id,
    subagent: row.subagent === null ? null : (json(row.subagent) as SubagentSpec),
    title: row.title,
    status: row.status,
    ledger: json(row.ledger) as LedgerContext,
    createdAt: row.created_at.getTime(),
    updatedAt: row.updated_at.getTime(),
  };
}

/** Runs `fn` as the session's person (RLS on), in its own transaction. */
export function asOwner<T>(services: AppServices, owner: SessionOwner, fn: (db: SessionsDb) => Promise<T>): Promise<T> {
  return withTenant(services.db, { userId: owner.userId, orgId: owner.orgId }, (trx) => fn(sessionsDb(trx)));
}

export interface PgSessionStoreOptions {
  readonly services: AppServices;
  readonly owner: SessionOwner;
  readonly newId: () => string;
  /** The task a new top-level session works on (its calls then bill under `task`), or null. */
  readonly taskFor?: (draft: { readonly title: string; readonly projectId: string }) => string | null;
}

export function pgSessionStore(options: PgSessionStoreOptions): SessionStorePort {
  const { services, owner } = options;
  const run = <T>(fn: (db: SessionsDb) => Promise<T>): Promise<T> => asOwner(services, owner, fn);
  const now = (): Date => services.now();
  return {
    createSession: (draft) =>
      run(async (db) => {
        const id = options.newId();
        const taskId = draft.parentId === null ? (options.taskFor?.(draft) ?? null) : null;
        const ledger = ledgerFor(id, draft.projectId, draft.parentId, taskId);
        const at = now();
        const row = await db
          .insertInto('agent_sessions')
          .values({
            id,
            user_id: owner.userId,
            org_id: owner.orgId,
            project_id: draft.projectId,
            profile: draft.profile,
            mode: draft.mode,
            title: draft.title,
            parent_id: draft.parentId,
            subagent: draft.subagent === null ? null : JSON.stringify(draft.subagent),
            status: 'idle',
            ledger: JSON.stringify(ledger),
            task_id: taskId,
            created_at: at,
            updated_at: at,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return sessionOf(row);
      }),
    getSession: (sessionId) =>
      run(async (db) => {
        // A session in the Trash is gone for every reader (./lifecycle.ts): only Restore and the purge find it.
        const row = await db
          .selectFrom('agent_sessions')
          .selectAll()
          .where('id', '=', sessionId)
          .where('deleted_at', 'is', null)
          .executeTakeFirst();
        return row === undefined ? null : sessionOf(row);
      }),
    updateSession: (sessionId, patch) =>
      run(async (db) => {
        const row = await db
          .updateTable('agent_sessions')
          .set({
            ...(patch.mode === undefined ? {} : { mode: patch.mode }),
            ...(patch.title === undefined ? {} : { title: patch.title }),
            ...(patch.status === undefined ? {} : { status: patch.status }),
            updated_at: now(),
          })
          .where('id', '=', sessionId)
          .returningAll()
          .executeTakeFirst();
        if (row === undefined) throw new Error(`no session ${sessionId}`);
        // A turn starting or ending, or a new title: the person's chat strip shows it (./chat-strip-hints.ts).
        if (patch.status !== undefined || patch.title !== undefined) hintChatStrip(services, owner.userId);
        return sessionOf(row);
      }),
    listTurns: (sessionId, { limit }) =>
      run(async (db) => {
        const rows = await db
          .selectFrom('agent_turns')
          .select(['turn'])
          .where('session_id', '=', sessionId)
          .where('status', '<>', 'running')
          .where('rewound_at', 'is', null)
          .orderBy('started_at', 'desc')
          .orderBy('id', 'desc')
          .limit(limit)
          .execute();
        return rows.map((row) => json(row.turn) as Turn).reverse();
      }),
    saveTurn: (turn) =>
      run(async (db) => {
        await db
          .insertInto('agent_turns')
          .values({
            id: turn.id,
            session_id: turn.sessionId,
            user_id: owner.userId,
            status: turn.status,
            turn: JSON.stringify(turn),
            started_at: new Date(turn.startedAt),
            updated_at: now(),
            // The turn it follows: the newest one in the conversation as it starts (./versions.ts); after a clear, the
            // newest cleared one, so the first turn after it is no new version of the session's first turn (./clear.ts).
            parent_turn_id: sql<string>`coalesce((
              select prior.id from agent_turns as prior
              where prior.session_id = ${turn.sessionId} and prior.id <> ${turn.id}
                and (prior.rewound_at is null or prior.cleared_at is not null)
              order by prior.started_at desc, prior.id desc limit 1
            ), ${ROOT_TURN})`,
          })
          .onConflict((conflict) =>
            conflict.column('id').doUpdateSet({ status: turn.status, turn: JSON.stringify(turn), updated_at: now() }),
          )
          .execute();
        // An ended reply moved the session's activity (migration 0020's triggers): its strip dot may light.
        if (turn.status !== 'running') hintChatStrip(services, owner.userId);
      }),
    listTripwires: () => Promise.resolve([]),
  };
}

/** Deletes the session's row; its turns, events, pending cards and the other tables naming it cascade (migrations). */
export async function deleteSessionRow(services: AppServices, owner: SessionOwner, sessionId: string): Promise<void> {
  await asOwner(services, owner, async (db) => {
    await db.deleteFrom('agent_sessions').where('id', '=', sessionId).execute();
  });
  hintChatStrip(services, owner.userId);
}
