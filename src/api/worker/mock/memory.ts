/**
 * Memory's mock fragment: a small organization's notes kept in memory for the session (src/mocks/memory.mock.ts).
 * It applies the same rules the server does, in miniature: the viewer reaches their own person notes and the
 * organization's, review and history belong to the person they came from and to admins, and only a note the viewer
 * `canEdit` can be edited, forgotten or decided.
 */
import type { SharedMemory, SharedMemoryRevision, memoryApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { logParamsOf } from '../backend.ts';
import {
  countsOf,
  createMemoryMocks,
  MACHINE_PROFILE_MOCK,
  MEMORY_MOCK_IDS,
  pinsOf,
  SHARED_MEMORIES,
} from '../../../mocks/memory.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createMemoryMock: MockFeature<typeof memoryApi> = (mock) => {
  const data = mock.data.endpoints;
  let memories: SharedMemory[] = [...SHARED_MEMORIES];
  const revisions = new Map<string, SharedMemoryRevision[]>();

  const revise = (id: string, change: SharedMemoryRevision['change'], before: string | null, after: string | null) => {
    const list = revisions.get(id) ?? [];
    list.push({ id: mock.newId(), change, actorKind: 'person', before, after, at: mock.iso() });
    revisions.set(id, list);
  };
  const find = (id: string): SharedMemory => {
    const found = memories.find((m) => m.id === id);
    if (found === undefined) throw new ApiFailure(data.getSharedMemory.error.error);
    return found;
  };
  const replace = (next: SharedMemory): SharedMemory => {
    memories = memories.map((m) => (m.id === next.id ? next : m));
    return next;
  };

  return {
    listSharedMemories: ({ query }, ctx) =>
      mock.query('listSharedMemories', undefined, logParamsOf({ query }), ctx, data.listSharedMemories, (mode) => {
        if (mode === 'empty') return data.listSharedMemories.empty;
        const needle = query.q?.toLowerCase();
        const shown = memories.filter(
          (m) =>
            (query.scope !== 'mine' || m.anchor.kind === 'person') &&
            (query.anchorKind === undefined || m.anchor.kind === query.anchorKind) &&
            (query.anchorId === undefined || m.anchor.id === query.anchorId) &&
            (query.kind === undefined || m.kind === query.kind) &&
            (query.pinned !== true || m.pinned) &&
            (needle === undefined || m.text.toLowerCase().includes(needle)),
        );
        const status = query.status ?? 'published';
        const profile =
          query.anchorKind === 'machine' && query.anchorId === MEMORY_MOCK_IDS.machine ? MACHINE_PROFILE_MOCK : null;
        return {
          memories: shown.filter((m) => m.status === status),
          next: null,
          counts: countsOf(shown),
          pins: pinsOf(memories),
          profile,
        };
      }),
    getSharedMemory: ({ path }, ctx) =>
      mock.query('getSharedMemory', undefined, logParamsOf({ path }), ctx, data.getSharedMemory, () => ({
        memory: find(path.memoryId),
        revisions:
          (revisions.get(path.memoryId) ?? path.memoryId === MEMORY_MOCK_IDS.withHistory)
            ? data.getSharedMemory.revisions
            : [],
      })),
    createSharedMemory: ({ body }, ctx) =>
      mock.mutation('createSharedMemory', { kind: body.kind, scope: body.scope }, ctx, data.createSharedMemory, () => {
        const created: SharedMemory = {
          id: mock.newId(),
          anchor: {
            kind: body.scope,
            id:
              body.scope === 'project'
                ? (body.projectId ?? MEMORY_MOCK_IDS.project)
                : body.scope === 'machine'
                  ? (body.machineId ?? MEMORY_MOCK_IDS.machine)
                  : body.scope === 'person'
                    ? MEMORY_MOCK_IDS.viewer
                    : MEMORY_MOCK_IDS.organization,
          },
          kind: body.kind,
          text: body.text,
          area: body.scope === 'project' ? (body.area ?? null) : null,
          status: 'published',
          sourceKind: 'person',
          confidence: 1,
          toolName: body.toolName ?? null,
          supersededBy: null,
          learnedFrom: MEMORY_MOCK_IDS.viewer,
          canEdit: true,
          pinned: body.pinned === true,
          createdAt: mock.iso(),
          updatedAt: mock.iso(),
        };
        memories = [created, ...memories];
        revise(created.id, 'create', null, created.text);
        return created;
      }),
    updateSharedMemory: ({ path, body }, ctx) =>
      mock.mutation('updateSharedMemory', { memoryId: path.memoryId }, ctx, data.updateSharedMemory, () => {
        const current = find(path.memoryId);
        if (!current.canEdit) throw new ApiFailure(data.updateSharedMemory.error.error);
        const next = replace({
          ...current,
          ...(body.text === undefined ? {} : { text: body.text }),
          ...(body.kind === undefined ? {} : { kind: body.kind }),
          ...(body.pinned === undefined ? {} : { pinned: body.pinned }),
          updatedAt: mock.iso(),
        });
        const pin = body.text === undefined && body.kind === undefined ? body.pinned : undefined;
        revise(next.id, pin === undefined ? 'edit' : pin ? 'pin' : 'unpin', current.text, next.text);
        return next;
      }),
    forgetSharedMemory: ({ path }, ctx) =>
      mock.mutation('forgetSharedMemory', { memoryId: path.memoryId }, ctx, data.forgetSharedMemory, () => {
        const current = find(path.memoryId);
        if (!current.canEdit) throw new ApiFailure(data.forgetSharedMemory.error.error);
        revise(current.id, 'forget', current.text, null);
        return replace({ ...current, status: 'forgotten', updatedAt: mock.iso() });
      }),
    decideSharedMemory: ({ path, body }, ctx) =>
      mock.mutation(
        'decideSharedMemory',
        { memoryId: path.memoryId, decision: body.decision },
        ctx,
        data.decideSharedMemory,
        () => {
          const current = find(path.memoryId);
          if (current.status !== 'review' || !current.canEdit)
            throw new ApiFailure(data.decideSharedMemory.error.error);
          revise(current.id, body.decision === 'publish' ? 'publish' : 'forget', current.text, current.text);
          return replace({
            ...current,
            status: body.decision === 'publish' ? 'published' : 'forgotten',
            updatedAt: mock.iso(),
          });
        },
      ),
  };
};

export const memoryMockFragment: MockFragment<typeof memoryApi> = {
  data: createMemoryMocks,
  handlers: createMemoryMock,
};
