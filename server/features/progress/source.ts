/**
 * The real `ProgressSource` (A2b.18) for one request: the plan files through the project's own harness host (the way
 * plans and knowledge are read and written), lanes from the lanes service, what their agents last did from the
 * sessions' saved events, questions from the attention module's batches, the fleet from the machines service and the
 * queue from the durable queue's table. Everything but the files runs in the request's tenant transaction, so a
 * person sees the sessions, batches and runs row-level security lets them see, and nothing more.
 *
 * Reads only, except `write` (the plan file) and `answer` (the attention module's own answer path, unchanged).
 */
import { sql, type Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { answerBatchQuestion } from '../attention/questions.ts';
import { attentionDb } from '../attention/repo.ts';
import type { OpenProject } from '../code/workspace.ts';
import { laneWorkspacesOf, type ProjectLanes } from '../lanes/workspace.ts';
import { machinesOf } from '../machines/module.ts';
import { actorFor } from '../machines/service.ts';
import { harnessFiles, harnessOpener } from '../knowledge/files.ts';
import { runKeysOf } from '../sessions/run-starts.ts';
import type { SessionTables } from '../sessions/store.ts';
import { workQueueDb } from '../work-queue/repo.ts';
import type { LaneFact, QuestionFact } from './board.ts';
import type { PlanFile, ProgressSource } from './service.ts';

const MAX_LANES = 50;
/** The plan files a project may hold: `LEDGER.md` at its root and the `*.ledger.md` files in its data folder's `plans/`. */
export const planGlobs = (dataFolder: string): readonly string[] => ['LEDGER.md', `${dataFolder}/plans/*.ledger.md`];

const signal = (): AbortSignal => new AbortController().signal;

interface StepEvent {
  readonly type?: string;
  readonly step?: { readonly kind?: string; readonly call?: { readonly name?: string; readonly input?: unknown } };
}

/** `edit_file: server/x.ts`: the tool and the first thing it was given, kept short. */
export function stepText(event: string): string | null {
  let parsed: StepEvent;
  try {
    parsed = JSON.parse(event) as StepEvent;
  } catch {
    return null;
  }
  const call = parsed.step?.call;
  if (parsed.type !== 'step' || parsed.step?.kind !== 'tool' || call?.name === undefined) return null;
  const input = call.input;
  let target = '';
  if (typeof input === 'object' && input !== null) {
    const first = Object.values(input as Record<string, unknown>).find((value) => typeof value === 'string');
    if (typeof first === 'string') target = first.replace(/\s+/g, ' ').slice(0, 80);
  }
  return target === '' ? call.name : `${call.name}: ${target}`;
}

async function sessionActivity(
  db: Kysely<CoreTables>,
  projectId: string,
  sessionIds: readonly string[],
): Promise<Map<string, { at: number; step: string | null }>> {
  const out = new Map<string, { at: number; step: string | null }>();
  if (sessionIds.length === 0) return out;
  const sessions = db.$extendTables<SessionTables>();
  // The event is text (byte for byte as sent): SQLite reads JSON text with ->> directly.
  const mine = await sessions
    .selectFrom('agent_sessions')
    .select('id')
    .where('project_id', '=', projectId)
    .where('id', 'in', [...sessionIds])
    .execute();
  for (const { id } of mine) {
    // Each reply's last event by its key, then the newest reply that used a tool: a few rows per reply. A read of the
    // whole session here (its every event, on each poll of the lanes) held the event loop (../sessions/run-starts.ts).
    const { rows: runs } = await sql<{ run_key: string; at: string | null }>`
      select k.value as run_key, (
        select e.created_at || '' from agent_turn_events as e where e.run_key = k.value order by e.seq desc limit 1
      ) as at
      from json_each(${JSON.stringify(await runKeysOf(db, id))}) as k
      order by at desc`.execute(db);
    const newest = runs[0]?.at;
    if (newest === undefined || newest === null) continue;
    let tool: { readonly event: string } | undefined;
    for (const run of runs) {
      tool = await sessions
        .selectFrom('agent_turn_events')
        .select('event')
        .where('run_key', '=', run.run_key)
        .where('event', 'like', '{"type":"step"%')
        .where(sql<string>`(event -> 'step' ->> 'kind')`, '=', 'tool')
        .orderBy('seq', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (tool !== undefined) break;
    }
    out.set(id, { at: new Date(newest).getTime(), step: tool === undefined ? null : stepText(tool.event) });
  }
  return out;
}

/** The source for one signed-in person on one project; `work` is whether they may write the plan. */
export function progressSource(
  services: AppServices,
  db: Kysely<CoreTables>,
  principal: Principal,
  project: OpenProject,
  need: 'read' | 'work',
): ProgressSource | null {
  const open = harnessOpener(services, principal, project.id, need);
  if (open === null) return null;
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const attention = moduleRuns(services, 'attention');
  /** One harness host per call, closed at its end (the request's own plan reads and writes never share one). */
  const withFiles = async <T>(work: (files: ReturnType<typeof harnessFiles>) => Promise<T>): Promise<T> => {
    const files = harnessFiles(open, services.config.PROJECT_FOLDER);
    try {
      return await work(files);
    } finally {
      await files.close();
    }
  };
  return {
    now: () => services.now().getTime(),
    planFiles: () =>
      withFiles(async ({ files }) => {
        const found = new Set<string>();
        for (const glob of planGlobs(services.config.PROJECT_FOLDER))
          for (const path of await files.list(glob, signal())) found.add(path);
        return [...found].sort((a, b) => (a === 'LEDGER.md' ? -1 : b === 'LEDGER.md' ? 1 : a.localeCompare(b)));
      }),
    read: (path): Promise<PlanFile | null> =>
      withFiles(async ({ files }) => {
        const text = await files.read(path, signal());
        return text === null ? null : { text, tag: await files.tag(path, signal()) };
      }),
    write: (path, text, expected) =>
      withFiles(async ({ files }) => {
        if ((await files.tag(path, signal())) !== expected) {
          throw new HttpError('conflict', 'The plan changed while you were answering. Reload it and answer again.');
        }
        await files.write(path, text, signal());
      }),
    async lanes(): Promise<readonly LaneFact[] | null> {
      let list: Awaited<ReturnType<ProjectLanes['lanes']['list']>>;
      try {
        const { lanes } = await laneWorkspacesOf(services).lanes(project);
        list = (await lanes.list(project.id)).slice(0, MAX_LANES);
      } catch {
        // No sandbox runner or no repository here: the lanes are unknown, and the board says so.
        return null;
      }
      const activity = await sessionActivity(
        db,
        project.id,
        list.flatMap((lane) => lane.sessionIds),
      );
      return list.map((lane): LaneFact => {
        const seen = lane.sessionIds.flatMap((id) => {
          const found = activity.get(id);
          return found === undefined ? [] : [found];
        });
        const newest = seen.sort((a, b) => b.at - a.at)[0];
        return {
          id: lane.id,
          title: lane.title,
          branch: lane.branch,
          status: lane.status,
          sessionIds: lane.sessionIds,
          updatedAt: Date.parse(lane.updatedAt),
          lastEventAt: newest?.at ?? null,
          step: newest?.step ?? null,
        };
      });
    },
    async questions(): Promise<readonly QuestionFact[]> {
      // Local mode before the attention module runs there (L.6): no batches to read.
      if (!attention) return [];
      const rows = await attentionDb(db)
        .selectFrom('attention_batches')
        .select(['id', 'session_id', 'part'])
        .where('project_id', '=', project.id)
        .orderBy('updated_at', 'desc')
        .limit(100)
        .execute();
      return rows.flatMap((row) =>
        row.part.questions
          .filter((question) => question.status === 'open')
          .map((question): QuestionFact => ({
            batchId: row.id,
            questionId: question.id,
            sessionId: row.session_id,
            question: question.question,
            assumption: question.assumption,
            options: question.options,
            blocking: question.blocking,
          })),
      );
    },
    async answered(batchId, questionId) {
      if (!attention) return null;
      const row = await attentionDb(db)
        .selectFrom('attention_batches')
        .select('part')
        .where('id', '=', batchId)
        .where('project_id', '=', project.id)
        .executeTakeFirst();
      const question = row?.part.questions.find((candidate) => candidate.id === questionId);
      if (question?.status !== 'answered' || question.answer === null) return null;
      const labels = question.answer.optionIds.map(
        (id) => question.options.find((option) => option.id === id)?.label ?? id,
      );
      const text = question.answer.text?.trim() ?? '';
      return { answer: [...labels, ...(text === '' ? [] : [text])].join('; ') };
    },
    async answer(batchId, questionId, answer) {
      if (!attention) throw new HttpError('not_found', 'That batch does not exist.');
      const row = await attentionDb(db)
        .selectFrom('attention_batches')
        .select('id')
        .where('id', '=', batchId)
        .where('project_id', '=', project.id)
        .executeTakeFirst();
      if (row === undefined) throw new HttpError('not_found', 'That batch does not exist.');
      await answerBatchQuestion(db, services, owner, batchId, questionId, answer);
    },
    async machines() {
      const service = machinesOf(services);
      if (service === undefined) return [];
      const all = await service.listWithLevels(actorFor(principal));
      return all
        .filter(({ level }) => level.level !== 'none')
        .map(({ machine }) => ({
          name: machine.name,
          online: machine.connectedAt !== null && machine.revokedAt === null,
        }));
    },
    async queue() {
      // No durable queue in this app (local mode before L.6): the queue is unknown, and the board says so.
      if (!moduleRuns(services, 'work-queue')) return null;
      try {
        const rows = await workQueueDb(db)
          .selectFrom('work_runs')
          .select(['state', sql<string>`count(*)`.as('n')])
          .where('project_id', '=', project.id)
          .where('state', 'in', ['queued', 'resumed', 'running'])
          .groupBy('state')
          .execute();
        const n = (states: readonly string[]): number =>
          rows.filter((row) => states.includes(row.state)).reduce((sum, row) => sum + Number(row.n), 0);
        return { queued: n(['queued', 'resumed']), running: n(['running']) };
      } catch {
        return null;
      }
    },
  };
}
