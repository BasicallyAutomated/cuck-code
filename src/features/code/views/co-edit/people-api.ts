/**
 * The editor's `CollabApi` over the app's api (A4g.10): the contract's calls in the editor's own shapes. A refusal of
 * an edit becomes an Error whose message starts with the server's reason (`held`, `stale_revision`, …).
 */
import type {
  CodeSharedSync,
  CodeSharedCheck,
  CodeSharedParticipant,
  CodeSharedPerson,
} from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import type { CollabAnswer, CollabApi } from '@cuckcode/ui/code';

/** What a sync carries that the editor does not draw itself: the people list (with the viewer), agents, checks. */
export interface CoEditExtra {
  readonly people: readonly CodeSharedPerson[];
  readonly agents: readonly CodeSharedParticipant[];
  readonly checking: boolean;
  readonly lastCheck: CodeSharedCheck | null;
  readonly writtenRevision: number;
}

export function answerOf(sync: CodeSharedSync): CollabAnswer<CoEditExtra> {
  const nameOf = (agentId: string): string => sync.agents.find((agent) => agent.agentId === agentId)?.name ?? agentId;
  return {
    revision: sync.revision,
    text: sync.text,
    ops: sync.ops,
    you: sync.you,
    people: sync.people.map((person) => ({
      id: person.id,
      name: person.name,
      slot: person.slot,
      cursor: person.cursor,
    })),
    claims: sync.claims.map((claim) => ({
      id: claim.id,
      start: claim.start,
      end: claim.end,
      label: claim.note === '' ? nameOf(claim.agentId) : `${nameOf(claim.agentId)}: ${claim.note}`,
    })),
    extra: {
      people: sync.people,
      agents: sync.agents,
      checking: sync.checking,
      lastCheck: sync.lastCheck,
      writtenRevision: sync.writtenRevision,
    },
  };
}

export function coEditApi(api: ApiClient, projectId: string, path: string): CollabApi<CoEditExtra> {
  return {
    async sync(request, signal) {
      return answerOf(await api.syncCodeSharedFile(projectId, { path, ...request }, { signal }));
    },
    async edit(send) {
      try {
        await api.editCodeSharedFile(projectId, { path, revision: send.revision, edits: send.edits });
      } catch (error) {
        throw new Error(toApiErrorBody(error).message, { cause: error });
      }
    },
    leave() {
      void api.leaveCodeSharedFile(projectId, { path }).catch(() => undefined);
    },
  };
}
