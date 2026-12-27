/**
 * The agent and tools mock fragment: serves and changes the backend's AgentsStore (./agents-store.ts, seeded from
 * src/mocks/agents.mock.ts; it holds no data itself) and simulates the backend's background work:
 *  - a run waits in `queued`, then walks its steps (AGENTS_TIMING); when it ends it writes its report into a new
 *    conversation and adds a notification (`notification.created`); a prompt matching AGENTS_TRIGGERS.failRun fails
 *    at its second step;
 *  - a knowledge document is queued, then indexed in steps (a name matching AGENTS_TRIGGERS.failIndex fails);
 *  - a connector that needs sign-in connects a moment after `authorizeConnector` (the "user" finished the page).
 * User text (prompts, instructions, memories, titles) is never logged.
 */
import type {
  AgentRun,
  ApiError,
  AgentRunStep,
  Assistant,
  Connector,
  ConnectorDetails,
  ConversationSummary,
  Id,
  KnowledgeBaseDetails,
  KnowledgeDocument,
  LaneSummary,
  Message,
  SpaceDetails,
  ToolInfo,
  agentsApi,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import {
  AGENTS_ERRORS,
  AGENTS_LINKS,
  AGENTS_TIMING,
  AGENTS_TRIGGERS,
  connectorTools,
  isHttpsAddress,
  RUN_NOTIFICATION,
  RUN_REPORT,
  RUN_STEPS,
  runTitleFrom,
  toKnowledgeBase,
  toSpace,
  createAgentsMocks,
  ownLaneNames,
} from '../../../mocks/agents.mock.ts';
import { ASSISTANT_AUTHOR, USER_AUTHOR } from '../../../mocks/chat.mock.ts';
import { arraySequence, updatedKey } from '../../../mocks/paginate.ts';
import { logParamsOf } from '../backend.ts';
import { sleep } from '../delay.ts';
import { AgentsStore } from './agents-store.ts';
import type { MockContext, MockFeature, MockFragment } from './context.ts';

const fill = (template: string, values: Readonly<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

const blank = (value: string | undefined): boolean => value?.trim() === '';

/** Writes a finished conversation (an imported one, a run's report) into the chat store; answers its id. */
function writeConversation(
  mock: MockContext,
  title: string,
  messages: readonly { readonly role: 'user' | 'assistant'; readonly content: string; readonly createdAt: string }[],
  createdAt: string,
): Id {
  const template = mock.data.endpoints.createConversation.success;
  const id = mock.newId();
  mock.chat.ensure({ ...template, id, kind: 'assistant', title, createdAt, updatedAt: createdAt });
  const thread = mock.chat.conversations.thread(id);
  if (thread === undefined) return id;
  messages.forEach((entry, index) => {
    const previous = thread.at(thread.total);
    const message: Message = {
      id: mock.newId(),
      conversationId: id,
      role: entry.role,
      author: entry.role === 'user' ? USER_AUTHOR : ASSISTANT_AUTHOR,
      content: entry.content,
      status: 'complete',
      position: index + 1,
      createdAt: entry.createdAt,
      ...(previous ? { parentId: previous.id } : {}),
    };
    thread.append(message);
    mock.chat.touch(id, message);
  });
  return id;
}

export const createAgentsMock: MockFeature<typeof agentsApi> = (mock) => {
  const variants = mock.data.endpoints;
  const store = mock.agents;
  const lifetime = mock.realtime.lifetime;

  const fail = (error: ApiError): never => {
    throw new ApiFailure(error.error);
  };

  /** The lanes view and blame read a coding project: an id the workspace does not hold is `not_found`. */
  const codeProject = (projectId: Id): void => {
    if (mock.code && !mock.code.projects().some((project) => project.id === projectId)) {
      fail(AGENTS_ERRORS.codeProjectNotFound);
    }
  };

  // ── runs ──

  const findRun = (runId: Id): AgentRun =>
    store.runs.find((run) => run.id === runId) ?? fail(AGENTS_ERRORS.runNotFound);
  const putRun = (run: AgentRun): AgentRun => {
    store.runs = store.runs.map((item) => (item.id === run.id ? run : item));
    return run;
  };

  /** Ends a run: its report conversation (on success) and the notification. */
  const finishRun = (run: AgentRun, outcome: 'succeeded' | 'failed'): void => {
    const now = mock.iso();
    let finished: AgentRun;
    if (outcome === 'succeeded') {
      const markdown = fill(RUN_REPORT.markdown, { title: run.title, prompt: run.prompt });
      const conversationId = writeConversation(
        mock,
        run.title,
        [
          { role: 'user', content: run.prompt, createdAt: run.createdAt },
          { role: 'assistant', content: markdown, createdAt: now },
        ],
        run.createdAt,
      );
      finished = {
        ...run,
        status: 'succeeded',
        progress: 1,
        finishedAt: now,
        result: { summary: RUN_REPORT.summary, conversationId },
      };
    } else {
      finished = { ...run, status: 'failed', finishedAt: now, error: AGENTS_ERRORS.runFailed.error };
    }
    putRun(finished);
    const copy = RUN_NOTIFICATION[outcome];
    const notification = {
      id: mock.newId(),
      kind: 'system' as const,
      title: fill(copy.title, { title: run.title }),
      body: copy.body,
      createdAt: now,
      readAt: null,
      ...(finished.result ? { conversationId: finished.result.conversationId } : {}),
    };
    mock.inbox.push(notification);
    mock.realtime.push({ type: 'notification.created', notification });
  };

  /** Plays a run's steps in the background; stops when it is cancelled (or the backend goes away). */
  const simulateRun = async (runId: Id): Promise<void> => {
    await sleep(mock.latency(AGENTS_TIMING.queuedMs), lifetime);
    let run = findRun(runId);
    if (run.status !== 'queued') return;
    const failAt = AGENTS_TRIGGERS.failRun.test(run.prompt) ? 1 : -1;
    run = putRun({ ...run, status: 'running', startedAt: mock.iso() });
    for (let index = 0; index < run.steps.length; index += 1) {
      const startedAt = mock.iso();
      putRun({
        ...run,
        steps: run.steps.map((step, at) => (at === index ? { ...step, status: 'running', startedAt } : step)),
      });
      await sleep(mock.latency(AGENTS_TIMING.stepMs), lifetime);
      run = findRun(runId);
      if (run.status !== 'running') return;
      const failed = index === failAt;
      const finishedAt = mock.iso();
      run = putRun({
        ...run,
        progress: failed ? run.progress : (index + 1) / run.steps.length,
        steps: run.steps.map((step, at): AgentRunStep => {
          if (at === index) return { ...step, status: failed ? 'failed' : 'done', finishedAt };
          if (failed && at > index) return { ...step, status: 'skipped' };
          return step;
        }),
      });
      if (failed) {
        finishRun(run, 'failed');
        return;
      }
    }
    finishRun(run, 'succeeded');
  };

  // ── connectors and tools ──

  const findConnector = (connectorId: Id): ConnectorDetails =>
    store.connectors.get(connectorId) ?? fail(AGENTS_ERRORS.connectorNotFound);
  const withStatus = (connector: ConnectorDetails, status: Connector['status']): ConnectorDetails => {
    const tools = status === 'connected' ? connectorTools(connector.id, connector.name) : [];
    // Permissions the user already chose survive a reconnect.
    const kept = tools.map((tool) => connector.tools.find((known) => known.id === tool.id) ?? tool);
    return { ...connector, status, tools: kept, toolCount: kept.length, lastError: null };
  };
  const toConnector = ({ tools: _tools, ...connector }: ConnectorDetails): Connector => connector;
  /** What a connector's status is once it is (re)enabled: connected, unless it still needs sign-in. */
  const settledStatus = (connector: ConnectorDetails): Connector['status'] =>
    connector.authMethod !== 'none' && connector.tools.length === 0 && connector.status !== 'connected'
      ? 'needs_auth'
      : 'connected';

  const simulateAuthorization = async (connectorId: Id): Promise<void> => {
    await sleep(mock.latency(AGENTS_TIMING.authorizeMs), lifetime);
    const connector = store.connectors.get(connectorId);
    if (connector?.status !== 'needs_auth' && connector?.status !== 'error') return;
    store.connectors.set(connectorId, withStatus(connector, 'connected'));
  };

  // ── spaces and knowledge ──

  const findSpace = (spaceId: Id): SpaceDetails => store.spaces.get(spaceId) ?? fail(AGENTS_ERRORS.spaceNotFound);
  const spaceConversations = (spaceId: Id): ConversationSummary[] => {
    const all = mock.chat.summaries(undefined, 'assistant');
    const matches: ConversationSummary[] = [];
    for (let index = 0; index < all.length; index += 1) {
      const summary = all.at(index);
      if (mock.chat.conversations.get(summary.id)?.spaceId === spaceId) matches.push(summary);
    }
    return matches;
  };
  const serveSpace = (space: SpaceDetails): SpaceDetails => ({
    ...space,
    fileCount: space.files.length,
    conversationCount: spaceConversations(space.id).length,
  });
  const putSpace = (space: SpaceDetails): SpaceDetails => {
    const next = { ...space, updatedAt: mock.iso() };
    store.spaces.set(space.id, next);
    return serveSpace(next);
  };

  const findBase = (knowledgeBaseId: Id): KnowledgeBaseDetails =>
    store.knowledgeBases.get(knowledgeBaseId) ?? fail(AGENTS_ERRORS.knowledgeBaseNotFound);
  const putBase = (base: KnowledgeBaseDetails): KnowledgeBaseDetails => {
    const next: KnowledgeBaseDetails = {
      ...base,
      documentCount: base.documents.length,
      readyCount: base.documents.filter((document) => document.status === 'ready').length,
      updatedAt: mock.iso(),
    };
    store.knowledgeBases.set(base.id, next);
    return next;
  };
  const updateDocument = (baseId: Id, documentId: Id, change: Partial<KnowledgeDocument>): boolean => {
    const base = store.knowledgeBases.get(baseId);
    if (!base?.documents.some((document) => document.id === documentId)) return false;
    putBase({
      ...base,
      documents: base.documents.map((document) => (document.id === documentId ? { ...document, ...change } : document)),
    });
    return true;
  };

  const simulateIndexing = async (baseId: Id, document: KnowledgeDocument): Promise<void> => {
    await sleep(mock.latency(AGENTS_TIMING.indexQueuedMs), lifetime);
    const failing = AGENTS_TRIGGERS.failIndex.test(document.name);
    for (let step = 1; step <= AGENTS_TIMING.indexSteps; step += 1) {
      const progress = (step - 1) / AGENTS_TIMING.indexSteps;
      if (!updateDocument(baseId, document.id, { status: 'indexing', progress })) return;
      await sleep(mock.latency(AGENTS_TIMING.indexStepMs), lifetime);
      if (failing && step === 2) {
        updateDocument(baseId, document.id, { status: 'failed', error: AGENTS_ERRORS.indexFailed.error });
        return;
      }
    }
    updateDocument(baseId, document.id, {
      status: 'ready',
      progress: 1,
      chunkCount: Math.max(1, Math.round(document.sizeBytes / 4_000)),
    });
  };

  const background = (work: Promise<void>): void => {
    // Simulated server work ends with the backend (aborted sleeps) or on a removed record: nothing to report.
    work.catch(() => undefined);
  };

  const attachment = (attachmentId: Id) =>
    mock.attachments.get(attachmentId) ?? fail(mock.data.errors.attachmentNotFound);

  const findTool = (toolId: Id): ToolInfo =>
    store.tools().find((tool) => tool.id === toolId) ?? fail(AGENTS_ERRORS.toolNotFound);

  const conversation = (conversationId: Id) =>
    mock.chat.conversations.get(conversationId) ?? fail(mock.data.errors.conversationNotFound);

  return {
    // ── runs ──
    listAgentRuns: (_params, ctx) =>
      mock.query('listAgentRuns', undefined, null, ctx, variants.listAgentRuns, (mode) =>
        mode === 'empty' ? variants.listAgentRuns.empty : { runs: store.runs },
      ),
    getAgentRun: (params, ctx) =>
      mock.query('getAgentRun', undefined, logParamsOf(params), ctx, variants.getAgentRun, () =>
        findRun(params.path.runId),
      ),
    startAgentRun: ({ body }, ctx) =>
      mock.mutation('startAgentRun', null, ctx, variants.startAgentRun, () => {
        if (body.prompt.trim() === '') fail(AGENTS_ERRORS.blank);
        if (body.assistantId !== undefined && !store.assistants.some((item) => item.id === body.assistantId)) {
          fail(AGENTS_ERRORS.assistantNotFound);
        }
        const id = mock.newId();
        const given = body.title?.trim() ?? '';
        const title = given === '' ? runTitleFrom(body.prompt) : given;
        const run: AgentRun = {
          id,
          title,
          prompt: body.prompt.trim(),
          status: 'queued',
          progress: 0,
          steps: RUN_STEPS.map((stepTitle, index) => ({
            id: AGENTS_LINKS.runStepId(id, index),
            title: stepTitle,
            status: 'pending',
            startedAt: null,
            finishedAt: null,
          })),
          assistantId: body.assistantId ?? null,
          createdAt: mock.iso(),
          startedAt: null,
          finishedAt: null,
          result: null,
          error: null,
          taskId: null,
        };
        store.runs = [run, ...store.runs];
        background(simulateRun(id));
        return run;
      }),
    cancelAgentRun: (params, ctx) =>
      mock.mutation('cancelAgentRun', logParamsOf(params), ctx, variants.cancelAgentRun, () => {
        const run = findRun(params.path.runId);
        if (run.status !== 'queued' && run.status !== 'running') return run;
        return putRun({
          ...run,
          status: 'cancelled',
          finishedAt: mock.iso(),
          steps: run.steps.map((step) =>
            step.status === 'pending' || step.status === 'running' ? { ...step, status: 'skipped' } : step,
          ),
        });
      }),

    // ── assistants ──
    listAssistants: (_params, ctx) =>
      mock.query('listAssistants', undefined, null, ctx, variants.listAssistants, (mode) =>
        mode === 'empty' ? variants.listAssistants.empty : { assistants: store.assistants },
      ),
    createAssistant: ({ body }, ctx) =>
      mock.mutation('createAssistant', null, ctx, variants.createAssistant, () => {
        if (body.name.trim() === '') fail(AGENTS_ERRORS.blank);
        const now = mock.iso();
        const assistant: Assistant = {
          ...body,
          name: body.name.trim(),
          id: mock.newId(),
          createdAt: now,
          updatedAt: now,
        };
        store.assistants = [...store.assistants, assistant];
        return assistant;
      }),
    updateAssistant: (params, ctx) =>
      mock.mutation('updateAssistant', logParamsOf(params), ctx, variants.updateAssistant, () => {
        const current =
          store.assistants.find((item) => item.id === params.path.assistantId) ?? fail(AGENTS_ERRORS.assistantNotFound);
        if (blank(params.body.name)) fail(AGENTS_ERRORS.blank);
        const next: Assistant = { ...current, ...params.body, updatedAt: mock.iso() };
        store.assistants = store.assistants.map((item) => (item.id === next.id ? next : item));
        return next;
      }),
    deleteAssistant: (params, ctx) =>
      mock.mutation('deleteAssistant', logParamsOf(params), ctx, variants.deleteAssistant, () => {
        const { assistantId } = params.path;
        if (!store.assistants.some((item) => item.id === assistantId)) fail(AGENTS_ERRORS.assistantNotFound);
        store.assistants = store.assistants.filter((item) => item.id !== assistantId);
        return { id: assistantId };
      }),

    // ── prompts ──
    listPrompts: (params, ctx) => {
      const { q } = params.query;
      return mock.query(
        'listPrompts',
        undefined,
        q === undefined ? null : { q: '…' },
        ctx,
        variants.listPrompts,
        (mode) => {
          if (mode === 'empty') return variants.listPrompts.empty;
          const words = (q ?? '').trim().toLocaleLowerCase();
          const prompts =
            words === ''
              ? store.prompts
              : store.prompts.filter((prompt) => `${prompt.title}\n${prompt.body}`.toLocaleLowerCase().includes(words));
          return { prompts };
        },
      );
    },
    createPrompt: ({ body }, ctx) =>
      mock.mutation('createPrompt', null, ctx, variants.createPrompt, () => {
        if (body.title.trim() === '' || body.body.trim() === '') fail(AGENTS_ERRORS.blank);
        const id = mock.newId();
        const prompt = {
          id,
          title: body.title.trim(),
          body: body.body,
          visibility: body.visibility,
          shareUrl: body.visibility === 'shared' ? AGENTS_LINKS.promptShare(id) : null,
          updatedAt: mock.iso(),
        };
        store.prompts = [prompt, ...store.prompts];
        return prompt;
      }),
    updatePrompt: (params, ctx) =>
      mock.mutation('updatePrompt', logParamsOf(params), ctx, variants.updatePrompt, () => {
        const current =
          store.prompts.find((item) => item.id === params.path.promptId) ?? fail(AGENTS_ERRORS.promptNotFound);
        if (blank(params.body.title) || blank(params.body.body)) fail(AGENTS_ERRORS.blank);
        const visibility = params.body.visibility ?? current.visibility;
        const next = {
          ...current,
          ...params.body,
          visibility,
          shareUrl: visibility === 'shared' ? AGENTS_LINKS.promptShare(current.id) : null,
          updatedAt: mock.iso(),
        };
        store.prompts = [next, ...store.prompts.filter((item) => item.id !== next.id)];
        return next;
      }),
    deletePrompt: (params, ctx) =>
      mock.mutation('deletePrompt', logParamsOf(params), ctx, variants.deletePrompt, () => {
        const { promptId } = params.path;
        if (!store.prompts.some((item) => item.id === promptId)) fail(AGENTS_ERRORS.promptNotFound);
        store.prompts = store.prompts.filter((item) => item.id !== promptId);
        return { id: promptId };
      }),

    // ── memory and personalization ──
    listMemories: (_params, ctx) =>
      mock.query('listMemories', undefined, null, ctx, variants.listMemories, (mode) =>
        mode === 'empty' ? variants.listMemories.empty : { memories: store.memories },
      ),
    updateMemory: (params, ctx) =>
      mock.mutation('updateMemory', logParamsOf(params), ctx, variants.updateMemory, () => {
        const current =
          store.memories.find((item) => item.id === params.path.memoryId) ?? fail(AGENTS_ERRORS.memoryNotFound);
        if (params.body.text.trim() === '') fail(AGENTS_ERRORS.blank);
        const next = { ...current, text: params.body.text.trim(), updatedAt: mock.iso() };
        store.memories = store.memories.map((item) => (item.id === next.id ? next : item));
        return next;
      }),
    deleteMemory: (params, ctx) =>
      mock.mutation('deleteMemory', logParamsOf(params), ctx, variants.deleteMemory, () => {
        const { memoryId } = params.path;
        if (!store.memories.some((item) => item.id === memoryId)) fail(AGENTS_ERRORS.memoryNotFound);
        store.memories = store.memories.filter((item) => item.id !== memoryId);
        return { id: memoryId };
      }),
    clearMemories: (_params, ctx) =>
      mock.mutation('clearMemories', null, ctx, variants.clearMemories, () => {
        const deletedCount = store.memories.length;
        store.memories = [];
        return { deletedCount };
      }),
    getPersonalization: (_params, ctx) =>
      mock.query('getPersonalization', undefined, null, ctx, variants.getPersonalization, (mode) =>
        mode === 'empty' ? variants.getPersonalization.empty : store.personalization,
      ),
    updatePersonalization: ({ body }, ctx) =>
      mock.mutation('updatePersonalization', null, ctx, variants.updatePersonalization, () => {
        store.personalization = { ...store.personalization, ...body, updatedAt: mock.iso() };
        return store.personalization;
      }),

    // ── connectors and tools ──
    listConnectors: (_params, ctx) =>
      mock.query('listConnectors', undefined, null, ctx, variants.listConnectors, (mode) =>
        mode === 'empty'
          ? variants.listConnectors.empty
          : { connectors: [...store.connectors.values()].map(toConnector) },
      ),
    getConnector: (params, ctx) =>
      mock.query('getConnector', undefined, logParamsOf(params), ctx, variants.getConnector, () =>
        findConnector(params.path.connectorId),
      ),
    createConnector: ({ body }, ctx) =>
      mock.mutation('createConnector', null, ctx, variants.createConnector, () => {
        if (body.name.trim() === '') fail(AGENTS_ERRORS.blank);
        if (!isHttpsAddress(body.url)) fail(AGENTS_ERRORS.invalidUrl);
        const base: ConnectorDetails = {
          id: mock.newId(),
          name: body.name.trim(),
          url: body.url,
          authMethod: body.authMethod,
          status: 'needs_auth',
          enabled: true,
          toolCount: 0,
          lastError: null,
          createdAt: mock.iso(),
          tools: [],
        };
        const connector = body.authMethod === 'none' ? withStatus(base, 'connected') : base;
        store.connectors.set(connector.id, connector);
        return connector;
      }),
    updateConnector: (params, ctx) =>
      mock.mutation('updateConnector', logParamsOf(params), ctx, variants.updateConnector, () => {
        const current = findConnector(params.path.connectorId);
        if (blank(params.body.name)) fail(AGENTS_ERRORS.blank);
        const enabled = params.body.enabled ?? current.enabled;
        let next: ConnectorDetails = {
          ...current,
          ...(params.body.name === undefined ? {} : { name: params.body.name.trim() }),
          enabled,
        };
        if (!enabled) next = { ...next, status: 'disabled' };
        else if (current.status === 'disabled') next = withStatus(next, settledStatus(next));
        store.connectors.set(next.id, next);
        return next;
      }),
    deleteConnector: (params, ctx) =>
      mock.mutation('deleteConnector', logParamsOf(params), ctx, variants.deleteConnector, () => {
        const { connectorId } = params.path;
        findConnector(connectorId);
        store.connectors.delete(connectorId);
        return { id: connectorId };
      }),
    authorizeConnector: (params, ctx) =>
      mock.mutation('authorizeConnector', logParamsOf(params), ctx, variants.authorizeConnector, () => {
        const connector = findConnector(params.path.connectorId);
        if (connector.authMethod === 'none') fail(AGENTS_ERRORS.noAuthNeeded);
        if (connector.status !== 'connected') {
          store.connectors.set(connector.id, { ...connector, status: 'needs_auth', lastError: null });
          background(simulateAuthorization(connector.id));
        }
        return {
          authorizationUrl: AGENTS_LINKS.connectorAuthorization(connector.id),
          expiresAt: new Date(mock.now() + 10 * 60_000).toISOString(),
        };
      }),
    refreshConnector: (params, ctx) =>
      mock.mutation('refreshConnector', logParamsOf(params), ctx, variants.refreshConnector, () => {
        const connector = findConnector(params.path.connectorId);
        if (!connector.enabled) return connector;
        // A server that errored answers again once checked; one waiting for sign-in keeps waiting.
        const next = connector.status === 'needs_auth' ? connector : withStatus(connector, 'connected');
        store.connectors.set(next.id, next);
        return next;
      }),
    listTools: (_params, ctx) =>
      mock.query('listTools', undefined, null, ctx, variants.listTools, (mode) =>
        mode === 'empty' ? variants.listTools.empty : { tools: store.tools() },
      ),
    setToolPermission: (params, ctx) =>
      mock.mutation('setToolPermission', logParamsOf(params), ctx, variants.setToolPermission, () => {
        const tool = findTool(params.path.toolId);
        const next: ToolInfo = { ...tool, permission: params.body.permission };
        if (tool.source.kind === 'builtin') {
          store.builtinTools = store.builtinTools.map((item) => (item.id === next.id ? next : item));
        } else {
          const connector = findConnector(tool.source.connectorId);
          store.connectors.set(connector.id, {
            ...connector,
            tools: connector.tools.map((item) => (item.id === next.id ? next : item)),
          });
        }
        return next;
      }),

    // ── conversation context ──
    getConversationContext: (params, ctx) =>
      mock.query(
        'getConversationContext',
        undefined,
        logParamsOf(params),
        ctx,
        variants.getConversationContext,
        (mode) =>
          mode === 'empty'
            ? { ...variants.getConversationContext.empty, conversationId: params.path.conversationId }
            : store.context(conversation(params.path.conversationId)),
      ),
    getNewConversationContext: (params, ctx) =>
      mock.query(
        'getNewConversationContext',
        undefined,
        logParamsOf(params),
        ctx,
        variants.getNewConversationContext,
        (mode) => {
          if (mode === 'empty') return variants.getNewConversationContext.empty;
          const { conversationId: _none, ...defaults } = store.context({
            id: '',
            ...(params.query.temporary === true ? { temporary: true } : {}),
          });
          return defaults;
        },
      ),
    updateConversationContext: (params, ctx) =>
      mock.mutation('updateConversationContext', logParamsOf(params), ctx, variants.updateConversationContext, () => {
        const record = conversation(params.path.conversationId);
        store.setContext(record.id, params.body);
        return store.context(record);
      }),
    startConversationAgent: (params, ctx) =>
      mock.mutation('startConversationAgent', logParamsOf(params), ctx, variants.startConversationAgent, () => {
        const record = conversation(params.path.conversationId);
        if (record.kind !== 'assistant') fail(AGENTS_ERRORS.notAssistant);
        store.startAgent(record.id, () => mock.newId());
        return store.context(record);
      }),

    // ── spaces ──
    listSpaces: (_params, ctx) =>
      mock.query('listSpaces', undefined, null, ctx, variants.listSpaces, (mode) =>
        mode === 'empty'
          ? variants.listSpaces.empty
          : { spaces: [...store.spaces.values()].map((space) => toSpace(serveSpace(space))) },
      ),
    getSpace: (params, ctx) =>
      mock.query('getSpace', undefined, logParamsOf(params), ctx, variants.getSpace, () =>
        serveSpace(findSpace(params.path.spaceId)),
      ),
    createSpace: ({ body }, ctx) =>
      mock.mutation('createSpace', null, ctx, variants.createSpace, () => {
        if (body.name.trim() === '') fail(AGENTS_ERRORS.blank);
        const now = mock.iso();
        const space: SpaceDetails = {
          ...body,
          name: body.name.trim(),
          id: mock.newId(),
          fileCount: 0,
          conversationCount: 0,
          createdAt: now,
          updatedAt: now,
          files: [],
        };
        return putSpace(space);
      }),
    updateSpace: (params, ctx) =>
      mock.mutation('updateSpace', logParamsOf(params), ctx, variants.updateSpace, () => {
        const current = findSpace(params.path.spaceId);
        if (blank(params.body.name)) fail(AGENTS_ERRORS.blank);
        return putSpace({ ...current, ...params.body });
      }),
    deleteSpace: (params, ctx) =>
      mock.mutation('deleteSpace', logParamsOf(params), ctx, variants.deleteSpace, () => {
        const { spaceId } = params.path;
        findSpace(spaceId);
        store.spaces.delete(spaceId);
        return { id: spaceId };
      }),
    addSpaceFile: (params, ctx) =>
      mock.mutation('addSpaceFile', logParamsOf(params), ctx, variants.addSpaceFile, () => {
        const space = findSpace(params.path.spaceId);
        const file = attachment(params.body.attachmentId);
        return putSpace({
          ...space,
          files: [...space.files, { id: mock.newId(), attachment: file, addedAt: mock.iso() }],
        });
      }),
    removeSpaceFile: (params, ctx) =>
      mock.mutation('removeSpaceFile', logParamsOf(params), ctx, variants.removeSpaceFile, () => {
        const space = findSpace(params.path.spaceId);
        if (!space.files.some((file) => file.id === params.path.fileId)) fail(AGENTS_ERRORS.fileNotFound);
        return putSpace({ ...space, files: space.files.filter((file) => file.id !== params.path.fileId) });
      }),
    listSpaceConversations: (params, ctx) =>
      mock.query(
        'listSpaceConversations',
        params.path.spaceId,
        logParamsOf(params),
        ctx,
        variants.listSpaceConversations,
        (mode) => {
          if (mode === 'empty') return variants.listSpaceConversations.empty;
          findSpace(params.path.spaceId);
          return mock.page(arraySequence(spaceConversations(params.path.spaceId), updatedKey), params.query);
        },
      ),

    // ── knowledge ──
    listKnowledgeBases: (_params, ctx) =>
      mock.query('listKnowledgeBases', undefined, null, ctx, variants.listKnowledgeBases, (mode) =>
        mode === 'empty'
          ? variants.listKnowledgeBases.empty
          : { knowledgeBases: [...store.knowledgeBases.values()].map(toKnowledgeBase) },
      ),
    getKnowledgeBase: (params, ctx) =>
      mock.query('getKnowledgeBase', undefined, logParamsOf(params), ctx, variants.getKnowledgeBase, () =>
        findBase(params.path.knowledgeBaseId),
      ),
    createKnowledgeBase: ({ body }, ctx) =>
      mock.mutation('createKnowledgeBase', null, ctx, variants.createKnowledgeBase, () => {
        if (body.name.trim() === '') fail(AGENTS_ERRORS.blank);
        const now = mock.iso();
        return putBase({
          id: mock.newId(),
          name: body.name.trim(),
          description: body.description,
          documentCount: 0,
          readyCount: 0,
          createdAt: now,
          updatedAt: now,
          documents: [],
        });
      }),
    deleteKnowledgeBase: (params, ctx) =>
      mock.mutation('deleteKnowledgeBase', logParamsOf(params), ctx, variants.deleteKnowledgeBase, () => {
        const { knowledgeBaseId } = params.path;
        findBase(knowledgeBaseId);
        store.knowledgeBases.delete(knowledgeBaseId);
        return { id: knowledgeBaseId };
      }),
    addKnowledgeDocument: (params, ctx) =>
      mock.mutation('addKnowledgeDocument', logParamsOf(params), ctx, variants.addKnowledgeDocument, () => {
        const base = findBase(params.path.knowledgeBaseId);
        const file = attachment(params.body.attachmentId);
        const document: KnowledgeDocument = {
          id: mock.newId(),
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          status: 'queued',
          progress: 0,
          chunkCount: null,
          addedAt: mock.iso(),
          error: null,
        };
        const next = putBase({ ...base, documents: [...base.documents, document] });
        background(simulateIndexing(base.id, document));
        return next;
      }),
    removeKnowledgeDocument: (params, ctx) =>
      mock.mutation('removeKnowledgeDocument', logParamsOf(params), ctx, variants.removeKnowledgeDocument, () => {
        const base = findBase(params.path.knowledgeBaseId);
        if (!base.documents.some((document) => document.id === params.path.documentId)) {
          fail(AGENTS_ERRORS.documentNotFound);
        }
        return putBase({
          ...base,
          documents: base.documents.filter((document) => document.id !== params.path.documentId),
        });
      }),

    // ── import ──
    importConversations: ({ body }, ctx) =>
      mock.mutation(
        'importConversations',
        { source: body.source, count: body.conversations.length },
        ctx,
        variants.importConversations,
        () => {
          const conversationIds: Id[] = [];
          let skippedCount = 0;
          for (const item of body.conversations) {
            const key = `${body.source}:${item.sourceId}`;
            if (store.importedSourceIds.has(key)) {
              skippedCount += 1;
              continue;
            }
            store.importedSourceIds.add(key);
            const createdAt = item.createdAt ?? mock.iso();
            conversationIds.push(
              writeConversation(
                mock,
                item.title,
                item.messages.map((message) => ({ ...message, createdAt: message.createdAt ?? createdAt })),
                createdAt,
              ),
            );
          }
          return { importedCount: conversationIds.length, skippedCount, conversationIds };
        },
      ),
    listCodeLanes: (params, ctx) =>
      mock.query('listCodeLanes', undefined, logParamsOf(params), ctx, variants.listCodeLanes, (mode) => {
        codeProject(params.path.projectId);
        const lanes = mode === 'empty' ? variants.listCodeLanes.empty.data : store.lanes;
        return mock.page(arraySequence(lanes, updatedKey), params.query);
      }),
    // Merge back: the lane joins the queue (the mock's queue takes it at once and leaves it ready).
    markCodeLaneReady: (params, ctx) =>
      mock.mutation('markCodeLaneReady', logParamsOf(params), ctx, variants.markCodeLaneReady, () => {
        codeProject(params.path.projectId);
        const lane = store.lanes.find((candidate) => candidate.id === params.path.laneId);
        if (lane === undefined) return fail(AGENTS_ERRORS.laneNotFound);
        const ready: LaneSummary = {
          ...lane,
          status: 'ready',
          merge: { state: 'ready', reason: null, files: [], commit: null },
          updatedAt: mock.iso(),
        };
        store.lanes = store.lanes.map((candidate) => (candidate.id === lane.id ? ready : candidate));
        return ready;
      }),
    // Discard: the lane ends unmerged (the mock keeps it, abandoned).
    discardCodeLane: (params, ctx) =>
      mock.mutation('discardCodeLane', logParamsOf(params), ctx, variants.discardCodeLane, () => {
        codeProject(params.path.projectId);
        const lane = store.lanes.find((candidate) => candidate.id === params.path.laneId);
        if (lane === undefined) return fail(AGENTS_ERRORS.laneNotFound);
        const ended: LaneSummary = {
          ...lane,
          status: 'abandoned',
          merge: { state: 'abandoned', reason: null, files: [], commit: null },
          updatedAt: mock.iso(),
        };
        store.lanes = store.lanes.map((candidate) => (candidate.id === lane.id ? ended : candidate));
        return ended;
      }),
    // "Work in its own lane": the chat's open lane, or a new one that merges itself back.
    openCodeSessionLane: (params, ctx) =>
      mock.mutation('openCodeSessionLane', logParamsOf(params), ctx, variants.openCodeSessionLane, () => {
        codeProject(params.path.projectId);
        const { sessionId } = params.path;
        mock.code?.requireSession(sessionId);
        const held = store.lanes.find(
          (candidate) =>
            candidate.sessionIds.includes(sessionId) &&
            candidate.status !== 'merged' &&
            candidate.status !== 'abandoned',
        );
        if (held !== undefined) return held;
        const names = ownLaneNames(sessionId, store.lanes.length + 1);
        const lane: LaneSummary = {
          id: names.id,
          projectId: params.path.projectId,
          title: names.title,
          branch: names.branch,
          base: names.base,
          mode: 'acceptEdits',
          claims: [],
          status: 'active',
          ahead: 0,
          behind: 0,
          workers: [{ kind: 'session', id: sessionId, name: names.worker }],
          sessionIds: [sessionId],
          testState: null,
          overlaps: [],
          mergeReady: false,
          machineId: null,
          mergesItself: true,
          merge: { state: 'working', reason: null, files: [], commit: null },
          updatedAt: mock.iso(),
        };
        store.lanes = [...store.lanes, lane];
        return lane;
      }),
    getCodeBlame: (params, ctx) =>
      mock.query('getCodeBlame', undefined, logParamsOf(params), ctx, variants.getCodeBlame, () => {
        codeProject(params.path.projectId);
        return { ...variants.getCodeBlame.populated, path: params.query.path, line: params.query.line };
      }),
    // @gen:handlers
  };
};

/** Agents's fragment for the mock backend's table (./fragments.ts): loaded on the first agents request. */
export const agentsMockFragment: MockFragment<typeof agentsApi> = {
  data: createAgentsMocks,
  provides: (mock) => ({ agents: new AgentsStore(mock.data, mock.scenario) }),
  handlers: createAgentsMock,
};
