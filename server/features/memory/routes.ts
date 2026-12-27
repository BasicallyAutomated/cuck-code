/**
 * The six memory endpoints, behind the screens (My memories, a project's memories, a machine's notes on the Machines
 * page, Settings › AI memory: the app's memories, every anchor, for the local owner). Every handler starts from the
 * engine's visibility port; none reads a row around it. A list also says how many of the viewer's pinned notes fit
 * the fixed block (never silently dropped), and, for one named anchor, the profile written from its notes.
 */
import {
  compileScope,
  correctMemory,
  createMemory,
  editMemory,
  forgetMemory,
  MemoryRefusal,
  pinMemory,
  pinnedNotes,
  publishReviewed,
  provenanceFor,
  rejectReviewed,
  type Memory,
  type MemoryCaller,
  type MemoryRevision,
  type MemoryStatus,
} from '@cuckcode/memory';
import type { SharedMemory, SharedMemoryRevision } from '../../../src/api/contract/index.ts';
import {
  createSharedMemoryRequestSchema,
  decideSharedMemoryRequestSchema,
  editSharedMemoryRequestSchema,
  listSharedMemoriesQuerySchema,
  sharedMemoryDetailSchema,
  sharedMemoryPageSchema,
  sharedMemorySchema,
} from '../../../src/api/worker/http/memory.ts';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import type { EngineDeps } from '@cuckcode/memory';
import { callerOf, type MemoryServerOptions } from './engine.ts';
import { engineFor } from './engine-for.ts';
import { machinesReachedBy } from './machine-reach.ts';

const COUNT_STATUSES: readonly MemoryStatus[] = ['published', 'review', 'superseded', 'forgotten'];

function view(memory: Memory, canEdit: boolean): SharedMemory {
  const kind = memory.anchor.kind;
  return {
    id: memory.id,
    anchor: {
      kind: kind === 'project' || kind === 'organization' || kind === 'machine' ? kind : 'person',
      id: memory.anchor.id,
    },
    kind: memory.kind,
    text: memory.text,
    area: memory.area,
    status: memory.status,
    sourceKind: memory.provenance.sourceKind,
    confidence: memory.provenance.confidence,
    toolName: memory.toolName,
    supersededBy: memory.supersededBy,
    learnedFrom: memory.provenance.personId,
    canEdit,
    pinned: memory.pinned === true,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
  };
}

function revisionView(r: MemoryRevision): SharedMemoryRevision {
  return {
    id: r.id,
    change: r.change,
    actorKind: r.actor.kind,
    before: r.before?.text ?? null,
    after: r.after.text ?? null,
    at: r.at,
  };
}

/** A note changed by hand: the profile job rewrites the part of the fixed block (or the machine profile) it is under. */
async function profileAfter(deps: EngineDeps, anchor: Memory['anchor']): Promise<void> {
  await deps.host.jobs.enqueue({ kind: 'profile', anchor }, { dedupeKey: `profile:${anchor.kind}:${anchor.id}` });
}

function refused(error: unknown): never {
  if (error instanceof MemoryRefusal) {
    if (error.reason === 'forbidden') throw forbidden(error.message);
    if (error.reason === 'not-found') throw notFound('That memory');
    throw validation(error.message);
  }
  throw error;
}

export function registerMemoryRoutes(routes: Routes, services: AppServices, options: MemoryServerOptions): void {
  const projectIds = async (ctx: {
    principal: ReturnType<typeof signedIn>;
    db: Kysely<CoreTables>;
  }): Promise<readonly string[]> =>
    options.projectIdsFor === undefined ? [] : options.projectIdsFor(ctx.principal, services, ctx.db);

  async function open(ctx: Parameters<typeof signedIn>[0]) {
    const principal = signedIn(ctx);
    const orgId = principal.org?.id;
    if (orgId === undefined) throw validation('Pick an organisation first.');
    const machines = await machinesReachedBy(services, principal, ctx.db);
    const caller = callerOf(principal, await projectIds({ principal, db: ctx.db }), {
      machineIds: machines.map((machine) => machine.id),
    });
    const deps = await engineFor(ctx.db, orgId, services, options, ctx.traceparent, principal.userId);
    const filter = await deps.host.visibility.filterFor(caller);
    return { principal, caller, deps, filter };
  }

  const editable = (deps: EngineDeps, caller: MemoryCaller) => (m: Memory) =>
    deps.host.visibility
      .canWrite(caller, m.anchor, m.categoryId)
      .then((ok) => view(m, ok && m.status !== 'superseded' && m.status !== 'forgotten'));

  routes.add(
    'listSharedMemories',
    { query: listSharedMemoriesQuerySchema, response: sharedMemoryPageSchema },
    async ({ query, ctx }) => {
      const { caller, deps, filter } = await open(ctx);
      const base = {
        ...(query.scope === 'mine' ? { anchor: { kind: 'person' as const, id: caller.personId ?? '' } } : {}),
        ...(query.scope !== 'mine' && query.anchorKind !== undefined && query.anchorId !== undefined
          ? { anchor: { kind: query.anchorKind, id: query.anchorId } }
          : {}),
        // The app's memories filtered by where they apply: every anchor of one kind the caller may see.
        ...(query.scope !== 'mine' && query.anchorKind !== undefined && query.anchorId === undefined
          ? { anchorKind: query.anchorKind }
          : {}),
        ...(query.kind === undefined ? {} : { kind: query.kind }),
        ...(query.q === undefined ? {} : { text: query.q }),
        ...(query.pinned === true ? { pinned: true } : {}),
      };
      const admin = deps.admin;
      if (admin === null) throw new Error('the store lists');
      const page = await admin.list(
        {
          ...base,
          status: query.status ?? 'published',
          limit: query.limit ?? 50,
          ...(query.after === undefined ? {} : { after: query.after }),
        },
        filter,
      );
      const counts = Object.fromEntries(
        await Promise.all(
          COUNT_STATUSES.map(async (status) => [status, await admin.count({ ...base, status }, filter)]),
        ),
      ) as Record<MemoryStatus, number>;
      const toView = editable(deps, caller);
      // Every pin the viewer reaches, whatever this page's filter: how many ride the fixed block, how many wait.
      const pinned = await pinnedNotes(deps, caller, compileScope(caller).anchors);
      const named =
        query.scope !== 'mine' && query.anchorKind !== undefined && query.anchorId !== undefined
          ? { kind: query.anchorKind, id: query.anchorId }
          : null;
      const profile = named === null || deps.profiles === null ? null : await deps.profiles.getProfile(named);
      return {
        memories: await Promise.all(page.memories.map(toView)),
        next: page.next,
        counts,
        pins: {
          pinned: pinned.included.length + pinned.over.length,
          inBlock: pinned.included.length,
          budgetChars: pinned.budgetChars,
          usedChars: pinned.usedChars,
        },
        profile: profile === null || profile.text === '' ? null : profile.text,
      };
    },
  );

  routes.add('getSharedMemory', { response: sharedMemoryDetailSchema }, async ({ path, ctx }) => {
    const { caller, deps, filter } = await open(ctx);
    const memoryId = (path as { memoryId: string }).memoryId;
    if (!isUuid(memoryId)) throw notFound('That memory');
    const memory = await deps.host.storage.get(memoryId, filter);
    if (memory === null) throw notFound('That memory');
    const revisions = await deps.host.storage.revisions(memoryId, filter);
    return { memory: await editable(deps, caller)(memory), revisions: revisions.map(revisionView) };
  });

  routes.add(
    'createSharedMemory',
    { body: createSharedMemoryRequestSchema, response: sharedMemorySchema },
    async ({ body, ctx }) => {
      const { principal, caller, deps } = await open(ctx);
      const orgId = principal.org?.id ?? '';
      let anchor: { kind: 'person' | 'project' | 'organization' | 'machine'; id: string };
      if (body.scope === 'person') anchor = { kind: 'person', id: principal.userId };
      else if (body.scope === 'organization') anchor = { kind: 'organization', id: orgId };
      else if (body.scope === 'machine') {
        if (body.machineId === undefined) throw validation('A machine note needs a machineId.');
        anchor = { kind: 'machine', id: body.machineId };
      } else if (body.projectId !== undefined) anchor = { kind: 'project', id: body.projectId };
      else throw validation('A project note needs a projectId.');
      if (body.area !== undefined && anchor.kind !== 'project') throw validation('Only a project note names an area.');
      try {
        const memory = await createMemory(
          deps.host,
          caller,
          {
            anchor,
            kind: body.kind,
            categoryId: null,
            text: body.text,
            ...(body.area === undefined ? {} : { area: body.area }),
            provenance: provenanceFor(caller, null, 'person', 1),
            toolName: body.kind === 'tool' ? (body.toolName ?? null) : null,
            status: 'published',
            ...(body.pinned === true ? { pinned: true } : {}),
          },
          { kind: 'person', personId: principal.userId },
        );
        await deps.host.jobs.enqueue({ kind: 'embed', memoryId: memory.id }, { dedupeKey: `embed:${memory.id}` });
        await profileAfter(deps, memory.anchor);
        return view(memory, true);
      } catch (error) {
        return refused(error);
      }
    },
  );

  routes.add(
    'updateSharedMemory',
    { body: editSharedMemoryRequestSchema, response: sharedMemorySchema },
    async ({ path, body, ctx }) => {
      const { principal, caller, deps } = await open(ctx);
      const memoryId = (path as { memoryId: string }).memoryId;
      if (!isUuid(memoryId)) throw notFound('That memory');
      try {
        const actor = { kind: 'person', personId: principal.userId } as const;
        // A text change is a correction when the note was published: the old text stays as history, never overwritten.
        const filter = await deps.host.visibility.filterFor(caller);
        const current = await deps.host.storage.get(memoryId, filter);
        if (current === null) throw notFound('That memory');
        // Pinning alone is not an edit: the note keeps its text, its history gains a pin (or unpin) revision.
        if (body.text === undefined && body.kind === undefined && body.pinned !== undefined) {
          return view(await pinMemory(deps.host, caller, memoryId, body.pinned, actor), true);
        }
        if (body.text !== undefined && current.status === 'published') {
          const fresh = await correctMemory(deps.host, caller, memoryId, body.text, actor);
          const kindChanged =
            body.kind !== undefined && body.kind !== fresh.kind
              ? await editMemory(deps.host, caller, fresh.id, { kind: body.kind }, actor)
              : fresh;
          await deps.host.jobs.enqueue(
            { kind: 'embed', memoryId: kindChanged.id },
            { dedupeKey: `embed:${kindChanged.id}` },
          );
          await profileAfter(deps, kindChanged.anchor);
          const pinned =
            body.pinned === undefined
              ? kindChanged
              : await pinMemory(deps.host, caller, kindChanged.id, body.pinned, actor);
          return view(pinned, true);
        }
        const edited = await editMemory(
          deps.host,
          caller,
          memoryId,
          {
            ...(body.text === undefined ? {} : { text: body.text }),
            ...(body.kind === undefined ? {} : { kind: body.kind }),
          },
          actor,
        );
        await deps.host.jobs.enqueue({ kind: 'embed', memoryId }, { dedupeKey: `embed:${memoryId}` });
        await profileAfter(deps, edited.anchor);
        const pinned =
          body.pinned === undefined ? edited : await pinMemory(deps.host, caller, memoryId, body.pinned, actor);
        return view(pinned, true);
      } catch (error) {
        return refused(error);
      }
    },
  );

  routes.add('forgetSharedMemory', { response: sharedMemorySchema }, async ({ path, ctx }) => {
    const { principal, caller, deps } = await open(ctx);
    const memoryId = (path as { memoryId: string }).memoryId;
    if (!isUuid(memoryId)) throw notFound('That memory');
    try {
      const forgotten = await forgetMemory(deps.host, caller, memoryId, { kind: 'person', personId: principal.userId });
      await profileAfter(deps, forgotten.anchor);
      return view(forgotten, false);
    } catch (error) {
      return refused(error);
    }
  });

  routes.add(
    'decideSharedMemory',
    { body: decideSharedMemoryRequestSchema, response: sharedMemorySchema },
    async ({ path, body, ctx }) => {
      const { principal, caller, deps } = await open(ctx);
      const memoryId = (path as { memoryId: string }).memoryId;
      if (!isUuid(memoryId)) throw notFound('That memory');
      const actor = { kind: 'person', personId: principal.userId } as const;
      try {
        const memory =
          body.decision === 'publish'
            ? await publishReviewed(deps, caller, memoryId, actor)
            : await rejectReviewed(deps, caller, memoryId, actor);
        return view(memory, body.decision === 'publish');
      } catch (error) {
        return refused(error);
      }
    },
  );
}
