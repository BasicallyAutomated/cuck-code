/**
 * The memory job handlers: `memory.embed`, `memory.consolidate`, `memory.profile`, `memory.extract` (a pass over a
 * coding session or an assistant chat: ./learning/), and `memory.learnChats` (the sweep that queues the chats' passes).
 */
import { refreshProfile, runJob, type ExtractorModel, type MemoryJob } from '@cuckcode/memory';
import { confirmedAreasOf } from '../code/areas/repo.ts';
import { principalFor } from '../../core/auth/person.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { HttpError } from '../../core/errors.ts';
import type { JobContext, JobHandler } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { actorOf } from '../accounts/context.ts';
import { OwnerGone } from '../work-queue/principal.ts';
import { callerOf, type MemoryServerOptions } from './engine.ts';
import { engineFor } from './engine-for.ts';
import { serverExtractor } from './learning/extractor.ts';
import { EXTRACT_ATTEMPTS, LEARN_CHATS_JOB, learnedThrough, markLearned, sweepChats } from './learning/queue.ts';
import { loadSource, serverExclusions, SourceUnreadable, type LoadedSource } from './learning/sources.ts';
import { machinesReachedBy } from './machine-reach.ts';
import { projectIdsFromMembership } from './project-membership.ts';
import { MEMORY_REEMBED_JOB, reembedJob } from './reembed.ts';

interface Payload {
  readonly orgId: string;
  readonly job: MemoryJob;
}

type ExtractJob = Extract<MemoryJob, { kind: 'extract' }>;

function payloadOf(raw: unknown): Payload | null {
  const p = raw as Partial<Payload> | null;
  return typeof p?.orgId === 'string' && p.job !== undefined && typeof p.job.kind === 'string' ? (p as Payload) : null;
}

/**
 * One pass over a source, as its person (re-checked now: someone who left the organisation teaches nothing). The
 * exclusions decide before anything is read; the loader reads as the person; the extractor is billed and trailed.
 * Answers how it ended (also recorded on `memory_learned_sources`).
 */
async function runExtract(
  services: AppServices,
  options: MemoryServerOptions,
  orgId: string,
  job: ExtractJob,
  context: JobContext,
): Promise<string> {
  const source = job.source;
  const mark = async (through: Date, outcome: string): Promise<string> => {
    await markLearned(services.db, orgId, source, through, outcome, services.now());
    return outcome;
  };
  if (source.personId === null) return mark(services.now(), 'excluded');
  let principal: Principal;
  try {
    principal = await personRunPrincipal(services, source.personId, orgId);
  } catch (error) {
    if (error instanceof OwnerGone) return mark(services.now(), 'person-gone');
    throw error;
  }
  const actor = actorOf(principal);
  const since = await learnedThrough(services.db, orgId, source);
  const box: { loaded: LoadedSource | null; failure: unknown } = { loaded: null, failure: null };
  const base = await engineFor(services.db, orgId, services, options, context.traceParent);
  const model: ExtractorModel | null =
    options.model !== undefined
      ? options.model
      : serverExtractor(
          services,
          actor,
          () => ({
            projectId: box.loaded?.projectId ?? null,
            sessionId: source.kind === 'session' ? source.id : null,
          }),
          options.providerFor === undefined ? {} : { providerFor: options.providerFor },
        );
  const watched: ExtractorModel | null =
    model === null
      ? null
      : {
          async complete(request, signal) {
            try {
              return await model.complete(request, signal);
            } catch (error) {
              box.failure = error;
              throw error;
            }
          },
        };
  const deps = {
    ...base,
    host: { ...base.host, exclusions: serverExclusions(services.db, orgId, services) },
    model: watched,
  };
  // The person's reach now: their projects and their machines (a machine note anchors only to one they reach).
  const machines = await machinesReachedBy(services, principal);
  const caller = callerOf(principal, await projectIdsFromMembership(principal, services), {
    machineIds: machines.map((machine) => machine.id),
  });
  let outcome;
  try {
    outcome = await runJob(
      deps,
      {
        load: async () => {
          const loaded = await loadSource(services, orgId, source, since);
          // Only a machine the person reaches can hold a note learned from them.
          const reached = new Set(machines.map((machine) => machine.id));
          box.loaded = {
            ...loaded,
            content: {
              ...loaded.content,
              machines: (loaded.content.machines ?? []).filter((machine) => reached.has(machine.id)),
            },
          };
          return { content: box.loaded.content, caller };
        },
      },
      job,
      context.signal,
    );
  } catch (error) {
    if (error instanceof SourceUnreadable) return mark(services.now(), error.reason);
    throw error;
  }
  if (outcome.kind !== 'extract') return 'unexpected';
  if (outcome.skipped === 'excluded') return mark(services.now(), 'excluded');
  if (outcome.skipped === 'no-model') return 'no-model';
  const through = box.loaded?.through ?? services.now();
  if (outcome.skipped === 'model-down') {
    // Refused by the blocks or the AI policy: said on the trail, never retried.
    if (box.failure instanceof HttpError && box.failure.code === 'forbidden') return mark(through, 'blocked');
    if (context.attempt < EXTRACT_ATTEMPTS) throw new Error('the memory extractor model is down; the pass retries');
    return mark(through, 'model-down');
  }
  return mark(through, 'learned');
}

/**
 * The source's person, in the job's organisation (../../core/auth/person.ts › `principalFor`, accounts phase 2b): the
 * pass runs with no recent sign-in, as an unattended run does. `OwnerGone` when the person is unknown or disabled, or
 * no longer a member of that organisation.
 */
export async function personRunPrincipal(services: AppServices, personId: string, orgId: string): Promise<Principal> {
  const principal = await principalFor(services.db, personId, services.now(), { orgId, reauthAt: new Date(0) });
  if (principal === null) throw new OwnerGone('the person this pass is for is gone or disabled');
  if (principal.org?.id !== orgId) throw new OwnerGone('the person this pass is for is no longer in its organisation');
  return principal;
}

export function memoryJobs(services: AppServices, options: MemoryServerOptions): Readonly<Record<string, JobHandler>> {
  const handler =
    (kind: MemoryJob['kind']): JobHandler =>
    async (raw, context) => {
      const payload = payloadOf(raw);
      if (payload?.job.kind !== kind) {
        context.log.warn({ type: `memory.${kind}` }, 'memory job with an unreadable payload; dropped');
        return;
      }
      if (payload.job.kind === 'extract') {
        const outcome = await runExtract(services, options, payload.orgId, payload.job, context);
        context.log.info({ type: 'memory.extract', outcome, source: payload.job.source.kind }, 'memory job done');
        return;
      }
      // System scope on purpose: a job has no signed-in request; the store names the organization in every query.
      const deps = await engineFor(services.db, payload.orgId, services, options, context.traceParent);
      const outcome = await runJob(
        deps,
        // Only `extract` reads a source, and it is handled above.
        { load: () => Promise.reject(new Error('only an extract job reads a source')) },
        payload.job,
        context.signal,
      );
      // The whole project's notes are part of every area's profile too: each confirmed area's follows (./areas.ts).
      if (
        payload.job.kind === 'profile' &&
        payload.job.anchor.kind === 'project' &&
        (payload.job.area ?? null) === null
      ) {
        for (const area of await confirmedAreasOf(services.db, payload.job.anchor.id)) {
          if (!area.promoted) await refreshProfile(deps, payload.job.anchor, area.path);
        }
      }
      context.log.info({ type: `memory.${kind}`, outcome: outcome.kind }, 'memory job done');
    };
  return {
    'memory.embed': handler('embed'),
    'memory.consolidate': handler('consolidate'),
    'memory.profile': handler('profile'),
    'memory.extract': handler('extract'),
    [MEMORY_REEMBED_JOB]: reembedJob(services),
    [LEARN_CHATS_JOB]: async (_raw, context) => {
      const queued = await sweepChats(services);
      if (queued > 0) context.log.info({ queued }, 'memory: chats queued for learning');
    },
  };
}
