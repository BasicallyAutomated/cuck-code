/**
 * The mock's agent and tools state (the agents fragment, ./agents.ts, serves and changes it; MockBackend reads the
 * conversation context and knowledge bases when it plays a reply): runs, assistants, prompts, memories, custom
 * instructions, connectors and tool permissions, per-conversation context, spaces and knowledge bases. Starts from
 * the seed in src/mocks/agents.mock.ts (or empty under `?mock=empty`) and lives as long as the backend.
 */
import {
  knowledgeBaseSearchable,
  type AgentRun,
  type LaneSummary,
  type Assistant,
  type Conversation,
  type ConversationContext,
  type ConnectorDetails,
  type Id,
  type KnowledgeBaseDetails,
  type MemoryItem,
  type Personalization,
  type SavedPrompt,
  type SpaceDetails,
  type ToolInfo,
} from '../../contract/index.ts';
import {
  BUILTIN_TOOLS,
  connectorDetails,
  SEED_ASSISTANTS,
  SEED_CONNECTORS,
  SEED_KNOWLEDGE_BASES,
  SEED_MEMORIES,
  SEED_PROMPTS,
  SEED_RUNS,
  SEED_SPACES,
} from '../../../mocks/agents.mock.ts';
import type { MockDataset } from '../../../mocks/index.ts';
import type { ScenarioState } from '../mock-scenario.ts';

/** What a conversation set for itself (absent fields follow the defaults). */
interface ContextOverride {
  readonly useMemory?: boolean;
  readonly connectorIds?: readonly Id[];
  readonly knowledgeBaseIds?: readonly Id[];
}

export class AgentsStore {
  /** Newest first. */
  runs: AgentRun[];
  assistants: Assistant[];
  /** Most recently updated first. */
  prompts: SavedPrompt[];
  /** Newest first. */
  memories: MemoryItem[];
  personalization: Personalization;
  readonly connectors = new Map<Id, ConnectorDetails>();
  builtinTools: ToolInfo[];
  readonly spaces = new Map<Id, SpaceDetails>();
  readonly knowledgeBases = new Map<Id, KnowledgeBaseDetails>();
  readonly #contexts = new Map<Id, ContextOverride>();
  /** The agent sessions started for a conversation before its first reply (`startConversationAgent`). */
  readonly #agents = new Map<Id, Id>();
  /** Export ids already imported (an import skips them). */
  readonly importedSourceIds = new Set<string>();
  /** The project's lanes (Merge back changes one); the scenario's own list for every other variant. */
  lanes: LaneSummary[];

  constructor(data: MockDataset, scenario: ScenarioState) {
    const empty = (endpoint: Parameters<ScenarioState['seedsEmpty']>[0]): boolean => scenario.seedsEmpty(endpoint);
    this.runs = empty('listAgentRuns') ? [] : [...SEED_RUNS];
    this.assistants = empty('listAssistants') ? [] : [...SEED_ASSISTANTS];
    this.prompts = empty('listPrompts') ? [] : [...SEED_PROMPTS].reverse();
    this.memories = empty('listMemories') ? [] : [...SEED_MEMORIES].reverse();
    this.personalization = empty('getPersonalization')
      ? data.endpoints.getPersonalization.empty
      : data.endpoints.getPersonalization.populated;
    if (!empty('listConnectors')) {
      for (const connector of SEED_CONNECTORS) this.connectors.set(connector.id, connectorDetails(connector));
    }
    this.builtinTools = empty('listTools') ? [] : [...BUILTIN_TOOLS];
    if (!empty('listSpaces')) for (const space of SEED_SPACES) this.spaces.set(space.id, space);
    if (!empty('listKnowledgeBases')) {
      for (const base of SEED_KNOWLEDGE_BASES) this.knowledgeBases.set(base.id, base);
    }
    this.lanes = empty('listCodeLanes') ? [] : [...data.endpoints.listCodeLanes.populated.data];
  }

  /** Every tool: built-in, then each connected and enabled connector's. */
  tools(): ToolInfo[] {
    const fromConnectors = [...this.connectors.values()].flatMap((connector) =>
      connector.enabled && connector.status === 'connected' ? connector.tools : [],
    );
    return [...this.builtinTools, ...fromConnectors];
  }

  /** The context a conversation sees (its own choices over the defaults); a chat not created yet has no id. */
  context(conversation: Pick<Conversation, 'id' | 'temporary' | 'assistantId'>): ConversationContext {
    const override = this.#contexts.get(conversation.id) ?? {};
    const agentSession = this.#agents.get(conversation.id);
    const memoryAvailable = this.personalization.useMemory && conversation.temporary !== true;
    const assistant =
      conversation.assistantId === undefined
        ? undefined
        : this.assistants.find((item) => item.id === conversation.assistantId);
    const connectorIds = override.connectorIds;
    const knowledgeIds = override.knowledgeBaseIds ?? assistant?.knowledgeBaseIds ?? [];
    return {
      conversationId: conversation.id,
      useMemory: memoryAvailable && (override.useMemory ?? true),
      memoryAvailable,
      ...(agentSession === undefined
        ? {}
        : {
            agent: {
              sessionId: agentSession,
              permissionMode: 'ask' as const,
              modes: ['plan', 'ask', 'acceptEdits'] as const,
              tools: [],
              projectless: true,
            },
          }),
      connectors: [...this.connectors.values()]
        .filter((connector) => connector.enabled)
        .map((connector) => {
          const available = connector.status === 'connected';
          return {
            id: connector.id,
            name: connector.name,
            available,
            enabled: available && (connectorIds === undefined || connectorIds.includes(connector.id)),
          };
        }),
      knowledgeBases: [...this.knowledgeBases.values()].map((base) => ({
        id: base.id,
        name: base.name,
        available: knowledgeBaseSearchable(base),
        enabled: knowledgeIds.includes(base.id),
      })),
    };
  }

  /** Applies a conversation's change (lists replace). */
  /** The conversation's agent session, started now when it has none (`newId` names it). */
  startAgent(conversationId: Id, newId: () => Id): void {
    if (!this.#agents.has(conversationId)) this.#agents.set(conversationId, newId());
  }

  setContext(conversationId: Id, patch: ContextOverride): void {
    this.#contexts.set(conversationId, { ...this.#contexts.get(conversationId), ...patch });
  }

  /** The knowledge bases a conversation's replies search: on there, with documents ready. */
  activeKnowledge(conversation: Conversation): KnowledgeBaseDetails[] {
    return this.context(conversation)
      .knowledgeBases.filter((base) => base.enabled && base.available)
      .flatMap((base) => {
        const details = this.knowledgeBases.get(base.id);
        return details ? [details] : [];
      });
  }
}
