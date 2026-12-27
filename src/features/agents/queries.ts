/**
 * The Agents tab's server state: one query per list and record, shared by its hooks (use-agents.ts), its views and
 * its manifest's `prefetch` (feature.ts), so keys and requests cannot drift apart. Light on purpose (no React, no
 * copy): the manifest is part of the entry chunk.
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';
import type { AgentRun, Id, KnowledgeBase } from '../../api/contract/index.ts';

/** Every key starts with the feature id. */
export const AGENTS_KEYS = {
  all: ['agents'] as const,
  runs: ['agents', 'runs'] as const,
  run: (runId: Id) => ['agents', 'runs', runId] as const,
  assistants: ['agents', 'assistants'] as const,
  prompts: ['agents', 'prompts'] as const,
  memories: ['agents', 'memories'] as const,
  personalization: ['agents', 'personalization'] as const,
  connectors: ['agents', 'connectors'] as const,
  connector: (connectorId: Id) => ['agents', 'connectors', connectorId] as const,
  tools: ['agents', 'tools'] as const,
  spaces: ['agents', 'spaces'] as const,
  space: (spaceId: Id) => ['agents', 'spaces', spaceId] as const,
  spaceConversations: (spaceId: Id) => ['agents', 'spaces', spaceId, 'conversations'] as const,
  knowledgeBases: ['agents', 'knowledge'] as const,
  knowledgeBase: (knowledgeBaseId: Id) => ['agents', 'knowledge', knowledgeBaseId] as const,
  models: ['agents', 'models'] as const,
} as const;

/** How often a list with work in progress (a running run, a document indexing) is asked again. */
export const LIVE_POLL_MS = 1_500;

const isActiveRun = (run: AgentRun): boolean => run.status === 'queued' || run.status === 'running';

export function runsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: AGENTS_KEYS.runs,
    queryFn: ({ signal }) => api.listAgentRuns({ signal }),
    // Runs move on their own: follow them while any is unfinished.
    refetchInterval: (query) => (query.state.data?.runs.some(isActiveRun) === true ? LIVE_POLL_MS : false),
  });
}

export function runQuery(api: ApiClient, runId: Id) {
  return queryOptions({
    queryKey: AGENTS_KEYS.run(runId),
    queryFn: ({ signal }) => api.getAgentRun(runId, { signal }),
    refetchInterval: (query) =>
      query.state.data !== undefined && isActiveRun(query.state.data) ? LIVE_POLL_MS : false,
  });
}

export function assistantsQuery(api: ApiClient) {
  return queryOptions({ queryKey: AGENTS_KEYS.assistants, queryFn: ({ signal }) => api.listAssistants({ signal }) });
}

export function promptsQuery(api: ApiClient) {
  return queryOptions({ queryKey: AGENTS_KEYS.prompts, queryFn: ({ signal }) => api.listPrompts({}, { signal }) });
}

export function personalizationQuery(api: ApiClient) {
  return queryOptions({
    queryKey: AGENTS_KEYS.personalization,
    queryFn: ({ signal }) => api.getPersonalization({ signal }),
  });
}

export function connectorsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: AGENTS_KEYS.connectors,
    queryFn: ({ signal }) => api.listConnectors({ signal }),
    // A connector being authorized connects on its own (the sign-in page finishes elsewhere).
    refetchInterval: (query) =>
      query.state.data?.connectors.some((connector) => connector.status === 'needs_auth') === true
        ? LIVE_POLL_MS * 2
        : false,
  });
}

export function connectorQuery(api: ApiClient, connectorId: Id) {
  return queryOptions({
    queryKey: AGENTS_KEYS.connector(connectorId),
    queryFn: ({ signal }) => api.getConnector(connectorId, { signal }),
    refetchInterval: (query) => (query.state.data?.status === 'needs_auth' ? LIVE_POLL_MS * 2 : false),
  });
}

export function toolsQuery(api: ApiClient) {
  return queryOptions({ queryKey: AGENTS_KEYS.tools, queryFn: ({ signal }) => api.listTools({ signal }) });
}

export function spacesQuery(api: ApiClient) {
  return queryOptions({ queryKey: AGENTS_KEYS.spaces, queryFn: ({ signal }) => api.listSpaces({ signal }) });
}

export function spaceQuery(api: ApiClient, spaceId: Id) {
  return queryOptions({
    queryKey: AGENTS_KEYS.space(spaceId),
    queryFn: ({ signal }) => api.getSpace(spaceId, { signal }),
  });
}

/** The newest conversations of a space (one page: the sheet lists them, the chat has the rest). */
export const SPACE_CONVERSATIONS_LIMIT = 30;

export function spaceConversationsQuery(api: ApiClient, spaceId: Id) {
  return queryOptions({
    queryKey: AGENTS_KEYS.spaceConversations(spaceId),
    queryFn: ({ signal }) => api.listSpaceConversations(spaceId, { limit: SPACE_CONVERSATIONS_LIMIT }, { signal }),
  });
}

/** How often a list follows a project index at work (a pass over a large repository takes minutes). */
export const INDEX_POLL_MS = 5_000;

/** A project index still at work: waiting for its run, or reading files. */
const indexing = (index: KnowledgeBase['index']): boolean => index?.status === 'queued' || index?.status === 'indexing';

export function knowledgeBasesQuery(api: ApiClient) {
  return queryOptions({
    queryKey: AGENTS_KEYS.knowledgeBases,
    queryFn: ({ signal }) => api.listKnowledgeBases({ signal }),
    // A project's index fills in the background (a whole repository takes minutes): follow its count meanwhile.
    refetchInterval: (query) =>
      query.state.data?.knowledgeBases.some((base) => indexing(base.index)) === true ? INDEX_POLL_MS : false,
  });
}

export function knowledgeBaseQuery(api: ApiClient, knowledgeBaseId: Id) {
  return queryOptions({
    queryKey: AGENTS_KEYS.knowledgeBase(knowledgeBaseId),
    queryFn: ({ signal }) => api.getKnowledgeBase(knowledgeBaseId, { signal }),
    // Documents and a project's index fill on their own: follow them while any is queued or indexing.
    refetchInterval: (query) =>
      query.state.data?.documents.some((document) => document.status === 'queued' || document.status === 'indexing') ===
      true
        ? LIVE_POLL_MS
        : indexing(query.state.data?.index)
          ? INDEX_POLL_MS
          : false,
  });
}

/** The model list (an assistant's default model), shared with nothing else in this feature. */
export function modelsQuery(api: ApiClient) {
  return queryOptions({ queryKey: AGENTS_KEYS.models, queryFn: ({ signal }) => api.listModels({ signal }) });
}
