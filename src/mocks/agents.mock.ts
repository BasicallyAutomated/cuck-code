/**
 * Stub data for the agent and tools API (src/api/contract/agents.ts): ALL of its mock data lives here, keyed by
 * endpoint id (the `?mock=` grammar picks a variant), plus the seed the mock's AgentsStore starts from, the run
 * scripts, the knowledge-base reply and the timings of the simulated background work. Timestamps are fixed relative
 * to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type {
  AgentRun,
  AgentRunList,
  CodeBlame,
  LaneList,
  LaneSummary,
  Assistant,
  AssistantList,
  ClearMemoriesResult,
  Connector,
  ConnectorAuthorization,
  ConnectorDetails,
  ConnectorList,
  ConversationContext,
  NewConversationContext,
  ConversationSummary,
  CursorPage,
  DeletedRecord,
  ImportConversationsResult,
  KnowledgeBase,
  KnowledgeBaseDetails,
  KnowledgeBaseList,
  KnowledgeDocument,
  MemoryItem,
  MemoryList,
  MessagePart,
  Personalization,
  PromptList,
  SavedPrompt,
  SpaceDetails,
  SpaceList,
  ToolInfo,
  ToolList,
} from '../api/contract/index.ts';
import {
  MOCK_EPOCH_MS,
  partEvent,
  sendMessageMutation,
  STREAM_DROPPED,
  streamVariants,
  type StreamedParts,
} from './chat.mock.ts';
import { SAMPLE_SESSION_ID } from './code.mock.ts';
import { KNOWLEDGE_INDEX_BASE_ID, SAMPLE_KNOWLEDGE_INDEX } from './knowledge-index.mock.ts';
import { apiError } from './errors.ts';
export { estimateTokens, MOCK_PRICING } from './usage.mock.ts';
import type { MockMutationVariants, MockStreamVariants, MockVariants } from './types.ts';

const MINUTE = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE).toISOString();

/** Simulated background work (ms, before `latencyScale`). */
export const AGENTS_TIMING = {
  /** A run waits this long in `queued`, then each step takes `stepMs`. */
  queuedMs: 900,
  stepMs: 1_800,
  /** A knowledge document waits `queuedMs`, then indexes in `indexSteps` steps of `indexStepMs`. */
  indexQueuedMs: 600,
  indexStepMs: 500,
  indexSteps: 5,
  /** After `authorizeConnector`, the "user" finishes the sign-in page this long later. */
  authorizeMs: 2_500,
} as const;

/** Patterns the mock reacts to in user text (deterministic for e2e). */
export const AGENTS_TRIGGERS = {
  /** A run prompt containing it fails at its second step (to show a failed run). */
  failRun: /\bfail\b/i,
  /** A knowledge document whose name contains it fails to index. */
  failIndex: /\bcorrupt\b/i,
} as const;

// ── tools ──

export const BUILTIN_TOOLS: readonly ToolInfo[] = [
  {
    id: 'tool-web-search',
    name: 'web_search',
    title: 'Web search',
    description: 'Searches the web and reads the pages it finds.',
    source: { kind: 'builtin' },
    permission: 'allow',
    readOnly: true,
  },
  {
    id: 'tool-code',
    name: 'code_execution',
    title: 'Code execution',
    description: 'Runs Python in a sandbox to analyse data and make charts.',
    source: { kind: 'builtin' },
    permission: 'allow',
    readOnly: false,
  },
  {
    id: 'tool-image',
    name: 'image_generation',
    title: 'Image generation',
    description: 'Draws an image from a description.',
    source: { kind: 'builtin' },
    permission: 'ask',
    readOnly: false,
  },
  {
    id: 'tool-knowledge',
    name: 'knowledge_search',
    title: 'Knowledge search',
    description: 'Searches the knowledge bases turned on for the conversation.',
    source: { kind: 'builtin' },
    permission: 'allow',
    readOnly: true,
  },
];

/** The tools a connector offers once connected, by connector id (new connectors get GENERIC_CONNECTOR_TOOLS). */
const CONNECTOR_TOOLS: Readonly<Record<string, readonly Omit<ToolInfo, 'id' | 'source'>[]>> = {
  'conn-github': [
    {
      name: 'search_issues',
      title: 'Search issues',
      description: 'Finds issues and pull requests.',
      permission: 'allow',
      readOnly: true,
    },
    {
      name: 'read_file',
      title: 'Read a file',
      description: 'Reads a file from a repository.',
      permission: 'allow',
      readOnly: true,
    },
    {
      name: 'create_issue',
      title: 'Create an issue',
      description: 'Opens a new issue.',
      permission: 'ask',
      readOnly: false,
    },
    {
      name: 'merge_pull_request',
      title: 'Merge a pull request',
      description: 'Merges a pull request into its base branch.',
      permission: 'deny',
      readOnly: false,
    },
  ],
  'conn-linear': [
    {
      name: 'list_tasks',
      title: 'List tasks',
      description: 'Lists tasks in a team.',
      permission: 'allow',
      readOnly: true,
    },
    {
      name: 'update_task',
      title: 'Update a task',
      description: 'Changes a task’s status or assignee.',
      permission: 'ask',
      readOnly: false,
    },
  ],
};

export const GENERIC_CONNECTOR_TOOLS: readonly Omit<ToolInfo, 'id' | 'source'>[] = [
  {
    name: 'search',
    title: 'Search',
    description: 'Searches what the server holds.',
    permission: 'ask',
    readOnly: true,
  },
  {
    name: 'fetch',
    title: 'Fetch a record',
    description: 'Reads one record by its id.',
    permission: 'ask',
    readOnly: true,
  },
];

/** The tools of a connected connector. */
export function connectorTools(connectorId: string, connectorName: string): readonly ToolInfo[] {
  return (CONNECTOR_TOOLS[connectorId] ?? GENERIC_CONNECTOR_TOOLS).map((tool) => ({
    ...tool,
    id: `${connectorId}.${tool.name}`,
    source: { kind: 'connector', connectorId, connectorName },
  }));
}

export const SEED_CONNECTORS: readonly Connector[] = [
  {
    id: 'conn-github',
    name: 'GitHub',
    url: 'https://mcp.github.example.com/mcp',
    authMethod: 'oauth',
    status: 'connected',
    enabled: true,
    toolCount: 4,
    lastError: null,
    createdAt: at(20 * 24 * 60),
  },
  {
    id: 'conn-linear',
    name: 'Linear',
    url: 'https://mcp.linear.example.com/sse',
    authMethod: 'oauth',
    status: 'needs_auth',
    enabled: true,
    toolCount: 0,
    lastError: null,
    createdAt: at(3 * 24 * 60),
  },
  {
    id: 'conn-wiki',
    name: 'Team wiki',
    url: 'https://wiki.example.org/mcp',
    authMethod: 'api_key',
    status: 'error',
    enabled: true,
    toolCount: 0,
    lastError: apiError('unavailable', 'The server did not answer the MCP handshake.', 'mock-req-connector-wiki', true)
      .error,
    createdAt: at(26 * 60),
  },
];

/** A seeded connector with its tools. */
export function connectorDetails(connector: Connector): ConnectorDetails {
  return { ...connector, tools: connector.status === 'connected' ? connectorTools(connector.id, connector.name) : [] };
}

// ── assistants, prompts, memory, personalization ──

export const SEED_ASSISTANTS: readonly Assistant[] = [
  {
    id: 'asst-editor',
    name: 'Copy editor',
    description: 'Tightens prose and keeps the house style.',
    instructions:
      'You edit for clarity and brevity. Keep the author’s voice. Use sentence case for headings and the serial comma.',
    modelId: 'swift-1',
    toolIds: [],
    knowledgeBaseIds: ['kb-handbook'],
    createdAt: at(30 * 24 * 60),
    updatedAt: at(4 * 24 * 60),
  },
  {
    id: 'asst-research',
    name: 'Research analyst',
    description: 'Searches the web, compares sources and cites everything.',
    instructions: 'Answer with a short summary first, then the evidence. Cite every claim. Say when sources disagree.',
    modelId: 'kestrel-2',
    toolIds: ['tool-web-search', 'tool-code'],
    knowledgeBaseIds: [],
    createdAt: at(12 * 24 * 60),
    updatedAt: at(2 * 24 * 60),
  },
  {
    id: 'asst-triage',
    name: 'Issue triager',
    description: 'Reads new issues and suggests labels and owners.',
    instructions: 'For each issue: one-line summary, a severity, a suggested label and who should look at it.',
    modelId: null,
    toolIds: ['conn-github.search_issues', 'conn-github.read_file'],
    knowledgeBaseIds: [],
    createdAt: at(6 * 24 * 60),
    updatedAt: at(6 * 24 * 60),
  },
];

export const SEED_PROMPTS: readonly SavedPrompt[] = [
  {
    id: 'prompt-summary',
    title: 'Summarize for a busy reader',
    body: 'Summarize the text below in five bullet points, most important first. Keep each bullet under 15 words.\n\n',
    visibility: 'shared',
    shareUrl: `https://app.example.com/prompts/s/prompt-summary`,
    updatedAt: at(9 * 24 * 60),
  },
  {
    id: 'prompt-review',
    title: 'Review this code',
    body: 'Review the code below for bugs, unclear names and missing tests. List findings by severity.\n\n',
    visibility: 'private',
    shareUrl: null,
    updatedAt: at(5 * 24 * 60),
  },
  {
    id: 'prompt-email',
    title: 'Polite follow-up email',
    body: 'Write a short, friendly follow-up email about: ',
    visibility: 'private',
    shareUrl: null,
    updatedAt: at(2 * 24 * 60),
  },
  {
    id: 'prompt-explain',
    title: 'Explain like I’m new here',
    body: 'Explain the following to someone new to the field, with one everyday analogy: ',
    visibility: 'shared',
    shareUrl: 'https://app.example.com/prompts/s/prompt-explain',
    updatedAt: at(26 * 60),
  },
  {
    id: 'prompt-standup',
    title: 'Stand-up notes',
    body: 'Turn these notes into a stand-up update: yesterday, today, blockers.\n\n',
    visibility: 'private',
    shareUrl: null,
    updatedAt: at(3 * 60),
  },
];

export const SEED_MEMORIES: readonly MemoryItem[] = [
  {
    id: 'mem-units',
    text: 'Prefers metric units and 24-hour times.',
    createdAt: at(40 * 24 * 60),
    updatedAt: at(40 * 24 * 60),
    sourceConversationId: null,
  },
  {
    id: 'mem-role',
    text: 'Works as a product designer on a small team.',
    createdAt: at(21 * 24 * 60),
    updatedAt: at(21 * 24 * 60),
    sourceConversationId: 'conv-welcome',
  },
  {
    id: 'mem-tone',
    text: 'Likes short answers with an example, no preamble.',
    createdAt: at(14 * 24 * 60),
    updatedAt: at(10 * 24 * 60),
    sourceConversationId: null,
  },
  {
    id: 'mem-stack',
    text: 'Their app is built with React and TypeScript.',
    createdAt: at(6 * 24 * 60),
    updatedAt: at(6 * 24 * 60),
    sourceConversationId: 'conv-formatting',
  },
  {
    id: 'mem-trip',
    text: 'Planning a trip to Lisbon in November.',
    createdAt: at(2 * 24 * 60),
    updatedAt: at(2 * 24 * 60),
    sourceConversationId: null,
  },
];

export const SEED_PERSONALIZATION: Personalization = {
  aboutYou: 'I design and build small web apps. I read on my phone a lot.',
  responseStyle: 'Get to the point. Use lists when they help. British spelling.',
  useMemory: true,
  reviewerRules: 'Read-only commands on my own machines are always fine.',
  reviewerStrictness: 'relaxed',
  updatedAt: at(10 * 24 * 60),
};

// ── spaces and knowledge ──

/** A seeded upload (an Attachment) for spaces and knowledge bases. */
function file(id: string, name: string, mimeType: string, sizeBytes: number, minutesAgo: number) {
  return { id, name, mimeType, sizeBytes, url: `https://files.example.com/${id}`, createdAt: at(minutesAgo) };
}

export const SEED_SPACES: readonly SpaceDetails[] = [
  {
    id: 'space-launch',
    name: 'Autumn launch',
    description: 'Everything for the October release.',
    instructions: 'We are launching on 28 October. Audience: small product teams. Keep the tone calm and plain.',
    fileCount: 2,
    conversationCount: 0,
    createdAt: at(18 * 24 * 60),
    updatedAt: at(24 * 60),
    files: [
      {
        id: 'sf-brief',
        attachment: file('att-space-brief', 'Launch brief.pdf', 'application/pdf', 482_000, 18 * 24 * 60),
        addedAt: at(18 * 24 * 60),
      },
      {
        id: 'sf-metrics',
        attachment: file('att-space-metrics', 'Beta metrics.csv', 'text/csv', 36_400, 3 * 24 * 60),
        addedAt: at(3 * 24 * 60),
      },
    ],
  },
  {
    id: 'space-hiring',
    name: 'Hiring',
    description: 'Job posts, interview plans and scorecards.',
    instructions: 'Write inclusively. Never ask about age, family or health.',
    fileCount: 0,
    conversationCount: 0,
    createdAt: at(9 * 24 * 60),
    updatedAt: at(9 * 24 * 60),
    files: [],
  },
];

/** A ready document. */
function readyDocument(
  id: string,
  name: string,
  mimeType: string,
  sizeBytes: number,
  chunkCount: number,
  minutesAgo: number,
): KnowledgeDocument {
  return {
    id,
    name,
    mimeType,
    sizeBytes,
    status: 'ready',
    progress: 1,
    chunkCount,
    addedAt: at(minutesAgo),
    error: null,
  };
}

export const SEED_KNOWLEDGE_BASES: readonly KnowledgeBaseDetails[] = [
  {
    id: 'kb-handbook',
    name: 'Company handbook',
    description: 'Policies, benefits and how we work.',
    documentCount: 3,
    readyCount: 3,
    createdAt: at(60 * 24 * 60),
    updatedAt: at(7 * 24 * 60),
    documents: [
      readyDocument('kd-leave', 'Leave policy.pdf', 'application/pdf', 214_000, 38, 60 * 24 * 60),
      readyDocument('kd-remote', 'Remote work guide.md', 'text/markdown', 18_200, 12, 30 * 24 * 60),
      readyDocument('kd-expenses', 'Expenses.docx', 'application/msword', 96_500, 21, 7 * 24 * 60),
    ],
  },
  {
    id: 'kb-product',
    name: 'Product docs',
    description: 'Specs and release notes.',
    documentCount: 2,
    readyCount: 1,
    createdAt: at(14 * 24 * 60),
    updatedAt: at(50),
    documents: [
      readyDocument('kd-spec', 'Sync engine spec.md', 'text/markdown', 44_000, 27, 14 * 24 * 60),
      {
        id: 'kd-notes',
        name: 'Release notes 4.2.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1_250_000,
        status: 'failed',
        progress: 0.4,
        chunkCount: null,
        addedAt: at(50),
        error: apiError('validation', 'The PDF is password-protected.', 'mock-req-index-notes', false).error,
      },
    ],
  },
  {
    // A code project's base: its files are the index (counted, never listed as documents); no uploads yet.
    id: KNOWLEDGE_INDEX_BASE_ID,
    name: 'Sample project (code)',
    description: '',
    documentCount: 0,
    readyCount: 0,
    index: {
      status: SAMPLE_KNOWLEDGE_INDEX.status,
      filesIndexed: SAMPLE_KNOWLEDGE_INDEX.files.indexed,
      filesPending: SAMPLE_KNOWLEDGE_INDEX.files.pending,
      filesSkipped: SAMPLE_KNOWLEDGE_INDEX.files.skipped,
    },
    createdAt: at(30 * 24 * 60),
    updatedAt: at(12),
    documents: [],
    codeIndex: SAMPLE_KNOWLEDGE_INDEX,
  },
];

export const toKnowledgeBase = ({
  documents: _documents,
  codeIndex: _codeIndex,
  ...base
}: KnowledgeBaseDetails): KnowledgeBase => base;
export const toSpace = ({ files: _files, ...space }: SpaceDetails) => space;

// ── runs ──

/** The plan every run follows (step titles; the report step writes the result). */
export const RUN_STEPS = ['Plan the work', 'Search and read sources', 'Analyse what was found', 'Write the report'];

/** The finished report: written into a new conversation (`{title}` and `{prompt}` filled in). */
export const RUN_REPORT = {
  summary: 'Read 14 sources and wrote a two-page report with recommendations.',
  markdown: `# {title}

**Asked:** {prompt}

## Summary

Three findings stand out, in order of impact:

1. **The main constraint is time, not cost.** Every source that measured it agrees.
2. **Two options are clearly ahead.** They differ mostly in how much setup they need.
3. **One risk needs an owner** before anything ships.

## Recommendation

Start with the option that needs the least setup, measure for two weeks, then decide.

| Option | Setup | Ongoing effort |
| :--- | :---: | :---: |
| A | 1 day | Low |
| B | 1 week | Lowest |

## Sources

Fourteen articles, two reports and the team's own notes.`,
} as const;

export const SEED_RUNS: readonly AgentRun[] = [
  {
    id: 'run-competitors',
    title: 'Competitor pricing review',
    prompt: 'Compare the pricing pages of our five closest competitors and summarise how we differ.',
    status: 'succeeded',
    progress: 1,
    steps: RUN_STEPS.map((title, index) => ({
      id: `run-competitors-s${String(index + 1)}`,
      title,
      status: 'done',
      startedAt: at(26 * 60 - index * 4),
      finishedAt: at(26 * 60 - index * 4 - 3),
    })),
    assistantId: 'asst-research',
    createdAt: at(26 * 60 + 1),
    startedAt: at(26 * 60),
    finishedAt: at(26 * 60 - 15),
    result: { summary: RUN_REPORT.summary, conversationId: 'conv-research' },
    error: null,
    taskId: null,
  },
  {
    id: 'run-churn',
    title: 'Churn interviews digest',
    prompt: 'Read the twelve churn interview notes and list the top reasons people left.',
    status: 'failed',
    progress: 0.5,
    steps: RUN_STEPS.map((title, index) => ({
      id: `run-churn-s${String(index + 1)}`,
      title,
      status: index === 0 ? 'done' : index === 1 ? 'failed' : 'skipped',
      startedAt: index < 2 ? at(5 * 60 - index * 3) : null,
      finishedAt: index < 2 ? at(5 * 60 - index * 3 - 2) : null,
    })),
    assistantId: null,
    createdAt: at(5 * 60 + 1),
    startedAt: at(5 * 60),
    finishedAt: at(5 * 60 - 5),
    result: null,
    error: apiError('forbidden', 'The notes folder is not shared with the agent.', 'mock-req-run-churn', false).error,
    taskId: null,
  },
];

/** A run's title from its prompt (the first words). */
export function runTitleFrom(prompt: string): string {
  const words = prompt.trim().split(/\s+/u);
  const head = words.slice(0, 6).join(' ');
  return words.length > 6 ? `${head}…` : head;
}

// ── chat replies that use agent context ──

/** Template citation ids the backend binds to real knowledge documents. */
export const KNOWLEDGE_TEMPLATE_IDS = ['cite-template-kb-1', 'cite-template-kb-2'] as const;

/** A reply grounded in the conversation's knowledge bases: two citations, bound to their first ready documents. */
export const KNOWLEDGE_REPLY = {
  text: `Here is what your documents say.

- **The short answer:** yes, within the limits the policy sets [1].
- **The detail that matters:** it needs a manager’s approval two weeks ahead [1], and the guide adds how to hand over work while you are away [2].

Want me to draft the request?`,
  snippet: 'The passage the answer relies on.',
} as const;

function knowledgeCitation(index: 0 | 1): MessagePart {
  return {
    type: 'citation',
    id: KNOWLEDGE_TEMPLATE_IDS[index],
    title: index === 0 ? 'Document 1' : 'Document 2',
    url: `https://files.example.com/${KNOWLEDGE_TEMPLATE_IDS[index]}`,
    snippet: KNOWLEDGE_REPLY.snippet,
  };
}

const KNOWLEDGE_PARTS: StreamedParts = {
  before: [partEvent(0, knowledgeCitation(0)), partEvent(1, knowledgeCitation(1))],
  after: [],
  final: (text) => [knowledgeCitation(0), knowledgeCitation(1), { type: 'text', text }],
};

export const knowledgeReplyStream = streamVariants(KNOWLEDGE_REPLY.text, {
  accepted: true,
  errorBeforeStart: sendMessageMutation.error,
  midStreamError: STREAM_DROPPED,
  parts: KNOWLEDGE_PARTS,
}) satisfies MockStreamVariants;

/** Addresses and ids the mock makes up for new things (the worker holds no strings of its own). */
export const AGENTS_LINKS = {
  promptShare: (promptId: string): string => `https://app.example.com/prompts/s/${promptId}`,
  connectorAuthorization: (connectorId: string): string => `https://auth.example.com/connect/${connectorId}`,
  runStepId: (runId: string, index: number): string => `${runId}-s${String(index + 1)}`,
  /** A knowledge document as a citation's id and address. */
  citationId: (documentId: string): string => `cite-${documentId}`,
  documentUrl: (documentId: string): string => `https://files.example.com/${documentId}`,
} as const;

/** An absolute https URL (what a connector's address must be). */
export function isHttpsAddress(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Refusals the mock's agent fragment raises on its own (unknown ids, invalid bodies). */
/** "Work in its own lane" (`openCodeSessionLane`): a new lane's names, from its chat's session and the lane count. */
export const ownLaneNames = (sessionId: string, count: number) => ({
  id: `lane-${sessionId}-${String(count)}`,
  title: 'Own lane',
  branch: `session/own-lane-${sessionId.slice(0, 8)}`,
  base: 'main',
  worker: 'own-lane',
});

export const AGENTS_ERRORS = {
  runNotFound: apiError('not_found', 'Run not found.', 'mock-req-not-found-run', false),
  assistantNotFound: apiError('not_found', 'Assistant not found.', 'mock-req-not-found-assistant', false),
  promptNotFound: apiError('not_found', 'Prompt not found.', 'mock-req-not-found-prompt', false),
  memoryNotFound: apiError('not_found', 'Memory not found.', 'mock-req-not-found-memory', false),
  connectorNotFound: apiError('not_found', 'Connector not found.', 'mock-req-not-found-connector', false),
  toolNotFound: apiError('not_found', 'Tool not found.', 'mock-req-not-found-tool', false),
  spaceNotFound: apiError('not_found', 'Space not found.', 'mock-req-not-found-space', false),
  fileNotFound: apiError('not_found', 'File not found.', 'mock-req-not-found-space-file', false),
  knowledgeBaseNotFound: apiError('not_found', 'Knowledge base not found.', 'mock-req-not-found-kb', false),
  documentNotFound: apiError('not_found', 'Document not found.', 'mock-req-not-found-kb-doc', false),
  codeProjectNotFound: apiError('not_found', 'Project not found.', 'mock-req-not-found-code-project', false),
  laneNotFound: apiError('not_found', 'Lane not found.', 'mock-req-not-found-lane', false),
  notAssistant: apiError(
    'validation',
    'Only an assistant chat has an agent.',
    'mock-req-validation-not-assistant',
    false,
  ),
  blank: apiError('validation', 'A required field is blank.', 'mock-req-validation-agents-blank', false),
  invalidUrl: apiError('validation', 'The address must be an absolute https URL.', 'mock-req-validation-url', false),
  noAuthNeeded: apiError('conflict', 'This connector needs no sign-in.', 'mock-req-conflict-authorize', false),
  runFailed: apiError('server', 'A step of the run failed.', 'mock-req-run-failed', true),
  indexFailed: apiError('validation', 'The file could not be read for indexing.', 'mock-req-index-failed', false),
} as const;

/** The notification a finished run adds (`{title}` filled in). */
export const RUN_NOTIFICATION = {
  succeeded: { title: 'Run finished: {title}', body: 'Your background run is done. Open it to see the result.' },
  failed: { title: 'Run failed: {title}', body: 'Your background run stopped at a step. Open it to see why.' },
} as const;

// ── variants ──

const deleted = (id: string): DeletedRecord => ({ id });

const WORKING = { state: 'working', reason: null, files: [], commit: null } as const;

/**
 * Lanes of the sample project, one per merge state the Lanes panel and a lane's chat card show: the sample session's
 * own (working: its card offers Merge back), in the queue, being checked, waiting on the project folder, back with a
 * conflict, and merged.
 */
const SEED_LANES: readonly LaneSummary[] = [
  {
    id: 'lane-auth',
    projectId: 'project-sample',
    title: 'Auth refactor',
    branch: 'lane/auth-refactor',
    base: 'main',
    mode: 'acceptEdits',
    claims: ['src/auth/'],
    status: 'active',
    ahead: 3,
    behind: 0,
    workers: [{ kind: 'session', id: SAMPLE_SESSION_ID, name: 'auth-agent' }],
    sessionIds: [SAMPLE_SESSION_ID],
    testState: 'passed',
    overlaps: [],
    mergeReady: false,
    machineId: null,
    mergesItself: false,
    merge: WORKING,
    updatedAt: '2026-11-13T10:00:00.000Z',
  },
  {
    id: 'lane-tests',
    projectId: 'project-sample',
    title: 'Login tests',
    branch: 'lane/login-tests',
    base: 'main',
    mode: 'auto',
    claims: ['tests/login/'],
    status: 'ready',
    ahead: 1,
    behind: 0,
    workers: [{ kind: 'subagent', id: 'session-tests', name: 'tests-writer' }],
    sessionIds: ['session-tests'],
    testState: 'passed',
    overlaps: [],
    mergeReady: true,
    machineId: null,
    mergesItself: false,
    merge: { state: 'ready', reason: null, files: [], commit: null },
    updatedAt: '2026-11-13T10:05:00.000Z',
  },
  {
    id: 'lane-checkout',
    projectId: 'project-sample',
    title: 'Checkout totals',
    branch: 'session/checkout-totals-5c1d2e3f',
    base: 'main',
    mode: 'acceptEdits',
    claims: [],
    status: 'merging',
    ahead: 2,
    behind: 0,
    workers: [{ kind: 'session', id: 'session-checkout', name: 'checkout-totals-5c1d2e' }],
    sessionIds: ['session-checkout'],
    testState: null,
    overlaps: [],
    mergeReady: false,
    machineId: null,
    mergesItself: true,
    merge: { state: 'checking', reason: null, files: [], commit: null },
    updatedAt: '2026-11-13T10:06:00.000Z',
  },
  {
    id: 'lane-docs',
    projectId: 'project-sample',
    title: 'Docs pass',
    branch: 'session/docs-pass-8a9b0c1d',
    base: 'main',
    mode: 'acceptEdits',
    claims: [],
    status: 'waiting',
    ahead: 1,
    behind: 0,
    workers: [{ kind: 'session', id: 'session-docs', name: 'docs-pass-8a9b0c' }],
    sessionIds: ['session-docs'],
    testState: null,
    overlaps: [],
    mergeReady: false,
    machineId: null,
    mergesItself: true,
    merge: {
      state: 'waiting',
      reason: 'the project folder has uncommitted changes from "Fix the price list"',
      files: [],
      commit: null,
    },
    updatedAt: '2026-11-13T10:07:00.000Z',
  },
  {
    id: 'lane-prices',
    projectId: 'project-sample',
    title: 'Price rounding',
    branch: 'session/price-rounding-2e3f4a5b',
    base: 'main',
    mode: 'acceptEdits',
    claims: [],
    status: 'active',
    ahead: 1,
    behind: 1,
    workers: [{ kind: 'session', id: 'session-prices', name: 'price-rounding-2e3f4a' }],
    sessionIds: ['session-prices'],
    testState: null,
    overlaps: [],
    mergeReady: false,
    machineId: null,
    mergesItself: true,
    merge: { state: 'conflict', reason: null, files: ['src/math.ts'], commit: null },
    updatedAt: '2026-11-13T10:08:00.000Z',
  },
  {
    id: 'lane-readme',
    projectId: 'project-sample',
    title: 'Readme',
    branch: 'session/readme-6d7e8f9a',
    base: 'main',
    mode: 'acceptEdits',
    claims: [],
    status: 'merged',
    ahead: 0,
    behind: 0,
    workers: [{ kind: 'session', id: 'session-readme', name: 'readme-6d7e8f' }],
    sessionIds: ['session-readme'],
    testState: null,
    overlaps: [],
    mergeReady: false,
    machineId: null,
    mergesItself: true,
    merge: { state: 'merged', reason: null, files: [], commit: '9c8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b' },
    updatedAt: '2026-11-13T10:09:00.000Z',
  },
];

const SEED_BLAME: CodeBlame = {
  path: 'src/auth/login.ts',
  line: 12,
  commit: '4f2a9c1e0b7d3a5f6e8c9d0a1b2c3d4e5f6a7b8c',
  // The sample project's session: in the mock, "Open the transcript" shows its conversation.
  sessionId: SAMPLE_SESSION_ID,
  model: 'model-sample',
  reviewer: 'allow',
  laneId: 'lane-auth',
  coAuthors: [{ name: 'Sample Person', email: 'person@example.com' }],
};

export function createAgentsMocks() {
  const handbook = SEED_KNOWLEDGE_BASES[0];
  return {
    listAgentRuns: {
      populated: { runs: SEED_RUNS },
      empty: { runs: [] },
      error: apiError('unavailable', 'The agent service is unavailable.', 'mock-req-list-runs', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<AgentRunList>,
    getAgentRun: {
      populated: SEED_RUNS[0] as AgentRun,
      empty: SEED_RUNS[0] as AgentRun,
      error: apiError('not_found', 'Run not found.', 'mock-req-get-run', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<AgentRun>,
    startAgentRun: {
      /** A template: the backend answers the new run. */
      success: SEED_RUNS[0] as AgentRun,
      error: apiError('rate_limited', 'Too many runs at once; wait for one to finish.', 'mock-req-start-run', true),
    } satisfies MockMutationVariants<AgentRun>,
    cancelAgentRun: {
      success: SEED_RUNS[0] as AgentRun,
      error: apiError('conflict', 'The run already finished.', 'mock-req-cancel-run', false),
    } satisfies MockMutationVariants<AgentRun>,
    listAssistants: {
      populated: { assistants: SEED_ASSISTANTS },
      empty: { assistants: [] },
      error: apiError('unavailable', 'Assistants are unavailable.', 'mock-req-list-assistants', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<AssistantList>,
    createAssistant: {
      success: SEED_ASSISTANTS[0] as Assistant,
      error: apiError('validation', 'The assistant needs a name.', 'mock-req-create-assistant', false),
    } satisfies MockMutationVariants<Assistant>,
    updateAssistant: {
      success: SEED_ASSISTANTS[0] as Assistant,
      error: apiError('server', 'The assistant could not be saved.', 'mock-req-update-assistant', true),
    } satisfies MockMutationVariants<Assistant>,
    deleteAssistant: {
      success: deleted('asst-editor'),
      error: apiError('server', 'The assistant could not be deleted.', 'mock-req-delete-assistant', true),
    } satisfies MockMutationVariants<DeletedRecord>,
    listPrompts: {
      populated: { prompts: SEED_PROMPTS },
      empty: { prompts: [] },
      error: apiError('unavailable', 'The prompt library is unavailable.', 'mock-req-list-prompts', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<PromptList>,
    createPrompt: {
      success: SEED_PROMPTS[0] as SavedPrompt,
      error: apiError('validation', 'A prompt needs a title and text.', 'mock-req-create-prompt', false),
    } satisfies MockMutationVariants<SavedPrompt>,
    updatePrompt: {
      success: SEED_PROMPTS[0] as SavedPrompt,
      error: apiError('server', 'The prompt could not be saved.', 'mock-req-update-prompt', true),
    } satisfies MockMutationVariants<SavedPrompt>,
    deletePrompt: {
      success: deleted('prompt-summary'),
      error: apiError('server', 'The prompt could not be deleted.', 'mock-req-delete-prompt', true),
    } satisfies MockMutationVariants<DeletedRecord>,
    listMemories: {
      populated: { memories: SEED_MEMORIES },
      empty: { memories: [] },
      error: apiError('unavailable', 'Memory is unavailable.', 'mock-req-list-memories', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MemoryList>,
    updateMemory: {
      success: SEED_MEMORIES[0] as MemoryItem,
      error: apiError('server', 'The memory could not be saved.', 'mock-req-update-memory', true),
    } satisfies MockMutationVariants<MemoryItem>,
    deleteMemory: {
      success: deleted('mem-units'),
      error: apiError('server', 'The memory could not be forgotten.', 'mock-req-delete-memory', true),
    } satisfies MockMutationVariants<DeletedRecord>,
    clearMemories: {
      success: { deletedCount: SEED_MEMORIES.length },
      error: apiError('server', 'Memory could not be cleared.', 'mock-req-clear-memories', true),
    } satisfies MockMutationVariants<ClearMemoriesResult>,
    getPersonalization: {
      populated: SEED_PERSONALIZATION,
      empty: {
        aboutYou: '',
        responseStyle: '',
        useMemory: true,
        reviewerRules: '',
        reviewerStrictness: 'relaxed',
        updatedAt: at(0),
      },
      error: apiError('unavailable', 'Personalization is unavailable.', 'mock-req-get-personalization', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<Personalization>,
    updatePersonalization: {
      success: SEED_PERSONALIZATION,
      error: apiError('server', 'Your instructions could not be saved.', 'mock-req-update-personalization', true),
    } satisfies MockMutationVariants<Personalization>,
    listConnectors: {
      populated: { connectors: SEED_CONNECTORS },
      empty: { connectors: [] },
      error: apiError('unavailable', 'Connectors are unavailable.', 'mock-req-list-connectors', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ConnectorList>,
    getConnector: {
      populated: connectorDetails(SEED_CONNECTORS[0] as Connector),
      empty: { ...connectorDetails(SEED_CONNECTORS[0] as Connector), tools: [], toolCount: 0 },
      error: apiError('not_found', 'Connector not found.', 'mock-req-get-connector', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ConnectorDetails>,
    createConnector: {
      success: connectorDetails(SEED_CONNECTORS[0] as Connector),
      error: apiError('validation', 'Enter the server’s https address.', 'mock-req-create-connector', false),
    } satisfies MockMutationVariants<ConnectorDetails>,
    updateConnector: {
      success: connectorDetails(SEED_CONNECTORS[0] as Connector),
      error: apiError('server', 'The connector could not be saved.', 'mock-req-update-connector', true),
    } satisfies MockMutationVariants<ConnectorDetails>,
    deleteConnector: {
      success: deleted('conn-github'),
      error: apiError('server', 'The connector could not be removed.', 'mock-req-delete-connector', true),
    } satisfies MockMutationVariants<DeletedRecord>,
    authorizeConnector: {
      success: { authorizationUrl: 'https://auth.example.com/connect/template', expiresAt: at(-10) },
      error: apiError('unavailable', 'The server’s sign-in page is unavailable.', 'mock-req-authorize', true),
    } satisfies MockMutationVariants<ConnectorAuthorization>,
    refreshConnector: {
      success: connectorDetails(SEED_CONNECTORS[0] as Connector),
      error: apiError('unavailable', 'The server did not answer.', 'mock-req-refresh-connector', true),
    } satisfies MockMutationVariants<ConnectorDetails>,
    listTools: {
      populated: { tools: [...BUILTIN_TOOLS, ...connectorTools('conn-github', 'GitHub')] },
      empty: { tools: [] },
      error: apiError('unavailable', 'The tool registry is unavailable.', 'mock-req-list-tools', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ToolList>,
    setToolPermission: {
      success: BUILTIN_TOOLS[0] as ToolInfo,
      error: apiError('server', 'The permission could not be saved.', 'mock-req-tool-permission', true),
    } satisfies MockMutationVariants<ToolInfo>,
    getConversationContext: {
      populated: {
        conversationId: 'conv-template',
        useMemory: true,
        memoryAvailable: true,
        connectors: [],
        knowledgeBases: [],
      },
      empty: {
        conversationId: 'conv-template',
        useMemory: true,
        memoryAvailable: true,
        connectors: [],
        knowledgeBases: [],
      },
      error: apiError('unavailable', 'Conversation settings are unavailable.', 'mock-req-get-context', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ConversationContext>,
    getNewConversationContext: {
      populated: { useMemory: true, memoryAvailable: true, connectors: [], knowledgeBases: [] },
      empty: { useMemory: true, memoryAvailable: true, connectors: [], knowledgeBases: [] },
      error: apiError('unavailable', 'Conversation settings are unavailable.', 'mock-req-new-context', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<NewConversationContext>,
    updateConversationContext: {
      success: {
        conversationId: 'conv-template',
        useMemory: true,
        memoryAvailable: true,
        connectors: [],
        knowledgeBases: [],
      },
      error: apiError('server', 'The change could not be saved.', 'mock-req-update-context', true),
    } satisfies MockMutationVariants<ConversationContext>,
    startConversationAgent: {
      success: {
        conversationId: 'conv-template',
        useMemory: true,
        memoryAvailable: true,
        connectors: [],
        knowledgeBases: [],
        agent: {
          sessionId: 'chat-agent-template',
          permissionMode: 'ask',
          modes: ['plan', 'ask', 'acceptEdits'],
          tools: [],
          projectless: true,
        },
      },
      error: apiError('unavailable', 'The chat’s agent could not be started.', 'mock-req-start-agent', true),
    } satisfies MockMutationVariants<ConversationContext>,
    listSpaces: {
      populated: { spaces: SEED_SPACES.map(toSpace) },
      empty: { spaces: [] },
      error: apiError('unavailable', 'Spaces are unavailable.', 'mock-req-list-spaces', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<SpaceList>,
    getSpace: {
      populated: SEED_SPACES[0] as SpaceDetails,
      empty: { ...(SEED_SPACES[0] as SpaceDetails), files: [], fileCount: 0 },
      error: apiError('not_found', 'Space not found.', 'mock-req-get-space', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<SpaceDetails>,
    createSpace: {
      success: SEED_SPACES[0] as SpaceDetails,
      error: apiError('validation', 'The space needs a name.', 'mock-req-create-space', false),
    } satisfies MockMutationVariants<SpaceDetails>,
    updateSpace: {
      success: SEED_SPACES[0] as SpaceDetails,
      error: apiError('server', 'The space could not be saved.', 'mock-req-update-space', true),
    } satisfies MockMutationVariants<SpaceDetails>,
    deleteSpace: {
      success: deleted('space-launch'),
      error: apiError('server', 'The space could not be deleted.', 'mock-req-delete-space', true),
    } satisfies MockMutationVariants<DeletedRecord>,
    addSpaceFile: {
      success: SEED_SPACES[0] as SpaceDetails,
      error: apiError('validation', 'This file cannot be added.', 'mock-req-add-space-file', false),
    } satisfies MockMutationVariants<SpaceDetails>,
    removeSpaceFile: {
      success: SEED_SPACES[0] as SpaceDetails,
      error: apiError('server', 'The file could not be removed.', 'mock-req-remove-space-file', true),
    } satisfies MockMutationVariants<SpaceDetails>,
    listSpaceConversations: {
      populated: { data: [], prevCursor: null, nextCursor: null },
      empty: { data: [], prevCursor: null, nextCursor: null },
      error: apiError('unavailable', 'The space’s conversations are unavailable.', 'mock-req-space-convs', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<ConversationSummary>>,
    listKnowledgeBases: {
      populated: { knowledgeBases: SEED_KNOWLEDGE_BASES.map(toKnowledgeBase) },
      empty: { knowledgeBases: [] },
      error: apiError('unavailable', 'Knowledge bases are unavailable.', 'mock-req-list-kbs', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<KnowledgeBaseList>,
    getKnowledgeBase: {
      populated: handbook as KnowledgeBaseDetails,
      empty: { ...(handbook as KnowledgeBaseDetails), documents: [], documentCount: 0, readyCount: 0 },
      error: apiError('not_found', 'Knowledge base not found.', 'mock-req-get-kb', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<KnowledgeBaseDetails>,
    createKnowledgeBase: {
      success: handbook as KnowledgeBaseDetails,
      error: apiError('validation', 'The knowledge base needs a name.', 'mock-req-create-kb', false),
    } satisfies MockMutationVariants<KnowledgeBaseDetails>,
    deleteKnowledgeBase: {
      success: deleted('kb-handbook'),
      error: apiError('server', 'The knowledge base could not be deleted.', 'mock-req-delete-kb', true),
    } satisfies MockMutationVariants<DeletedRecord>,
    addKnowledgeDocument: {
      success: handbook as KnowledgeBaseDetails,
      error: apiError('validation', 'This file type cannot be indexed.', 'mock-req-add-kb-doc', false),
    } satisfies MockMutationVariants<KnowledgeBaseDetails>,
    removeKnowledgeDocument: {
      success: handbook as KnowledgeBaseDetails,
      error: apiError('server', 'The document could not be removed.', 'mock-req-remove-kb-doc', true),
    } satisfies MockMutationVariants<KnowledgeBaseDetails>,
    importConversations: {
      success: { importedCount: 0, skippedCount: 0, conversationIds: [] },
      error: apiError('server', 'The import could not be finished.', 'mock-req-import', true),
    } satisfies MockMutationVariants<ImportConversationsResult>,
    listCodeLanes: {
      populated: { data: SEED_LANES, prevCursor: null, nextCursor: null },
      empty: { data: [], prevCursor: null, nextCursor: null },
      error: apiError('unavailable', 'The lanes could not be read.', 'mock-req-list-lanes', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<LaneList>,
    discardCodeLane: {
      success: {
        ...(SEED_LANES[0] as LaneSummary),
        status: 'abandoned',
        merge: { state: 'abandoned', reason: null, files: [], commit: null },
      },
      error: apiError(
        'validation',
        'Its chat is answering now; discard the lane once the reply has ended.',
        'mock-req-lane-discard',
        false,
      ),
    } satisfies MockMutationVariants<LaneSummary>,
    openCodeSessionLane: {
      success: { ...(SEED_LANES[0] as LaneSummary), mergesItself: true },
      error: apiError('validation', 'The project folder is not a git repository.', 'mock-req-lane-open', false),
    } satisfies MockMutationVariants<LaneSummary>,
    markCodeLaneReady: {
      success: SEED_LANES[0] as LaneSummary,
      error: apiError(
        'validation',
        'The lane has uncommitted changes: commit them first.',
        'mock-req-lane-ready',
        false,
      ),
    } satisfies MockMutationVariants<LaneSummary>,
    getCodeBlame: {
      populated: SEED_BLAME,
      empty: { ...SEED_BLAME, commit: null, sessionId: null, model: null, reviewer: null, laneId: null, coAuthors: [] },
      error: apiError('not_found', 'That line is not in the file.', 'mock-req-blame', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeBlame>,
    // @gen:mock-variants
  };
}
