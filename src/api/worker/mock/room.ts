/**
 * The coordination room's mock fragment: serves the variants in src/mocks/room.mock.ts per project and scope. A post
 * is appended (a claim on something an agent holds answers the holder instead); a release marks the claim released
 * and appends the release; naming a lead replaces it.
 */
import type { RoomPost, RoomScope, RoomView, roomApi } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createRoomMocks, mockRoomPostId, NO_SUCH_ROOM_CLAIM } from '../../../mocks/room.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createRoomMock: MockFeature<typeof roomApi> = (mock) => {
  const data = mock.data.endpoints;
  const rooms = new Map<string, RoomView>();
  let counter = 0;
  const keyOf = (projectId: string, scope: RoomScope) => `${projectId}:${scope}`;
  const roomOf = (projectId: string, scope: RoomScope, mode: 'serve' | 'empty' = 'serve'): RoomView => {
    mock.code?.requireProject(projectId);
    const saved = rooms.get(keyOf(projectId, scope));
    if (saved !== undefined) return saved;
    const base = mode === 'empty' || scope === 'org' ? data.getCodeRoom.empty : data.getCodeRoom.populated;
    return { ...base, projectId, scope };
  };
  const save = (view: RoomView): RoomView => {
    const holding = view.posts.filter((post) => post.state === 'active');
    const next = { ...view, holding };
    rooms.set(keyOf(view.projectId, view.scope), next);
    return next;
  };
  return {
    getCodeRoom: ({ path, query }, ctx) => {
      const variants = data.getCodeRoom;
      return mock.query('getCodeRoom', path.projectId, null, ctx, variants, (mode) =>
        roomOf(path.projectId, query.scope ?? 'project', mode === 'empty' ? 'empty' : 'serve'),
      );
    },
    postToCodeRoom: ({ path, body }, ctx) => {
      const variants = data.postToCodeRoom;
      return mock.mutation('postToCodeRoom', null, ctx, variants, () => {
        const view = roomOf(path.projectId, body.scope);
        if (body.kind === 'claim' || body.kind === 'allocation') {
          const held = view.holding.find(
            (post) => post.resource?.kind === body.resource.kind && post.resource.name === body.resource.name,
          );
          if (held !== undefined) return { post: null, heldBy: held };
        }
        counter += 1;
        const template = variants.success.post;
        const holds = body.kind === 'claim' || body.kind === 'allocation';
        const post: RoomPost = {
          ...template,
          id: mockRoomPostId(counter),
          scope: body.scope,
          kind: body.kind,
          text: body.text ?? '',
          resource: body.kind === 'text' ? null : (body.resource ?? null),
          expiresAt: holds ? new Date(Date.parse(template.at) + body.minutes * 60_000).toISOString() : null,
          forAgent:
            body.kind === 'allocation'
              ? (view.agents.find((entry) => entry.sessionId === body.forSessionId)?.name ?? null)
              : body.kind === 'handoff'
                ? (body.forAgent ?? null)
                : null,
          state: holds ? 'active' : null,
        };
        save({ ...view, posts: [...view.posts, post] });
        return { post, heldBy: null };
      });
    },
    releaseCodeRoomClaim: ({ path, body }, ctx) => {
      const variants = data.releaseCodeRoomClaim;
      return mock.mutation('releaseCodeRoomClaim', null, ctx, variants, () => {
        const view = roomOf(path.projectId, body.scope);
        const claim = view.posts.find((post) => post.id === path.claimId);
        if (claim === undefined) throw new ApiFailure(NO_SUCH_ROOM_CLAIM.error);
        counter += 1;
        const release: RoomPost = {
          ...variants.success,
          id: mockRoomPostId(counter),
          scope: body.scope,
          text: body.text ?? '',
          resource: claim.resource,
          releases: path.claimId,
        };
        save({
          ...view,
          posts: [
            ...view.posts.map((post) => (post.id === path.claimId ? { ...post, state: 'released' as const } : post)),
            release,
          ],
        });
        return release;
      });
    },
    setCodeRoomLead: ({ path, body }, ctx) => {
      const variants = data.setCodeRoomLead;
      return mock.mutation('setCodeRoomLead', null, ctx, variants, () => {
        const view = roomOf(path.projectId, body.scope);
        const agent = view.agents.find((entry) => entry.sessionId === body.sessionId);
        return save({ ...view, lead: agent === undefined ? null : { sessionId: agent.sessionId, name: agent.name } });
      });
    },
    // @gen:handlers
  };
};

/** The room's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const roomMockFragment: MockFragment<typeof roomApi> = {
  needs: [codeApi],
  data: createRoomMocks,
  handlers: createRoomMock,
};
