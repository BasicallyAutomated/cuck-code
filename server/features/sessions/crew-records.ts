/**
 * A session's workers as its records keep them (backlog killed-background-work, no-resume-checkpoint): every subagent
 * a session's crews start is a session row of its own (`agent_sessions.parent_id`: its parent; `subagent`: its spec,
 * with its task, role, title and the model its parent named) and each of its rounds is a turn (`agent_turns`: its
 * status, its error, the model each step ran on). The crew in memory (./crew.ts) is the live view; when none is there
 * (this app restarted, or the session's crews were let go) the crew bar is read back from these rows, so a worker is
 * visible after the reply that started it, and one a restart cut off shows as stopped (./sweep.ts ends its round).
 */
import type { SubagentSpec, Turn } from '@cuckcode/agent-runtime';
import type { SubagentList, SubagentNode } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { asOwner, type SessionOwner } from './store.ts';

/** How deep a session's worker tree is read (a crew nests a few levels at most). */
const MAX_DEPTH = 6;
/** The most workers listed for one session (the newest). */
const MAX_WORKERS = 200;

const json = (value: unknown): unknown => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);

/** One worker as its rows record it. */
export interface WorkerRecord {
  readonly id: string;
  /** Its parent: the session's own id at the top of the tree. */
  readonly parentId: string;
  readonly title: string;
  readonly mode: SubagentNode['mode'];
  readonly spec: SubagentSpec | null;
  readonly createdAt: Date;
  /** Its newest round, or null before its first one was saved. */
  readonly turn: Turn | null;
  readonly rounds: number;
}

/** The model its newest round last ran on, else the one its parent named. */
function modelOf(record: WorkerRecord): string | null {
  const ran = record.turn?.steps.findLast((step) => step.kind === 'model' && step.modelId !== null);
  if (ran?.kind === 'model' && ran.modelId !== null) return ran.modelId;
  return record.spec?.worker?.modelId ?? record.spec?.claudeCode?.model ?? null;
}

/** A round's status as a crew card says it: a round a restart cut off (`interrupted`) is `stopped`. */
function statusOf(turn: Turn | null): SubagentNode['status'] {
  if (turn === null) return 'stopped';
  if (turn.status === 'running') return 'working';
  if (turn.status === 'done' || turn.status === 'failed') return turn.status;
  return 'stopped';
}

/** Every worker under `rootSessionId` (nested ones included), with its newest round, oldest first. */
export async function workerRecordsOf(
  services: AppServices,
  owner: SessionOwner,
  rootSessionId: string,
): Promise<readonly WorkerRecord[]> {
  return asOwner(services, owner, async (db) => {
    const rows: {
      id: string;
      parent_id: string | null;
      title: string;
      mode: SubagentNode['mode'];
      subagent: unknown;
      created_at: Date;
    }[] = [];
    let parents = [rootSessionId];
    for (let depth = 0; depth < MAX_DEPTH && parents.length > 0 && rows.length < MAX_WORKERS; depth += 1) {
      const level = await db
        .selectFrom('agent_sessions')
        .select(['id', 'parent_id', 'title', 'mode', 'subagent', 'created_at'])
        .where('parent_id', 'in', parents)
        .where('user_id', '=', owner.userId)
        .orderBy('created_at')
        .limit(MAX_WORKERS)
        .execute();
      rows.push(...level);
      parents = level.map((row) => row.id);
    }
    if (rows.length === 0) return [];
    const turns = await db
      .selectFrom('agent_turns')
      .select(['session_id', 'turn', 'started_at'])
      .where(
        'session_id',
        'in',
        rows.map((row) => row.id),
      )
      .orderBy('started_at')
      .execute();
    const newest = new Map<string, Turn>();
    const rounds = new Map<string, number>();
    for (const row of turns) {
      newest.set(row.session_id, json(row.turn) as Turn);
      rounds.set(row.session_id, (rounds.get(row.session_id) ?? 0) + 1);
    }
    return rows
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
      .slice(-MAX_WORKERS)
      .map((row) => ({
        id: row.id,
        parentId: row.parent_id ?? rootSessionId,
        title: row.title,
        mode: row.mode,
        spec: row.subagent === null ? null : (json(row.subagent) as SubagentSpec),
        createdAt: row.created_at,
        turn: newest.get(row.id) ?? null,
        rounds: rounds.get(row.id) ?? 0,
      }));
  });
}

/** A worker's card from its record (its spend and live line are not kept: null). */
export function nodeOfRecord(record: WorkerRecord, rootSessionId: string): SubagentNode {
  const endedAt = record.turn?.endedAt ?? null;
  return {
    subagentId: record.id,
    sessionId: record.id,
    parentId: record.parentId === rootSessionId ? null : record.parentId,
    role: record.spec?.role ?? 'coder',
    title: record.spec?.title ?? record.title,
    mode: record.mode,
    modelId: modelOf(record),
    modelReason: null,
    status: statusOf(record.turn),
    doingNow: null,
    progress: null,
    queuePosition: null,
    machineId: null,
    costUsd: null,
    startedAt: new Date(record.turn?.startedAt ?? record.createdAt.getTime()).toISOString(),
    endedAt: endedAt === null ? null : new Date(endedAt).toISOString(),
    supervisor: null,
    paused: false,
    checks: null,
    worker: null,
  };
}

/** `listCodeSubagents` with no crew of the session in memory: its workers from their records. */
export async function crewRecordsOf(
  services: AppServices,
  owner: SessionOwner,
  rootSessionId: string,
): Promise<SubagentList> {
  const records = await workerRecordsOf(services, owner, rootSessionId);
  return {
    data: records.map((record) => nodeOfRecord(record, rootSessionId)),
    allowed: null,
    workerSpend: null,
  };
}
