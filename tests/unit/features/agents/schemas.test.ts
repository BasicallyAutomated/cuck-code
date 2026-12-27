/** Agents: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  CodeBlame,
  LaneList,
  LaneSummary,
  AddUploadRequest,
  AgentRun,
  AgentRunList,
  AgentRunStep,
  Assistant,
  AssistantInput,
  AssistantList,
  AssistantPatch,
  ClearMemoriesResult,
  Connector,
  ConnectorAuthorization,
  ConnectorDetails,
  ConnectorList,
  ConnectorPatch,
  ContextSource,
  ConversationContext,
  NewConversationContext,
  ConversationContextPatch,
  CreateConnectorRequest,
  DeletedRecord,
  ImportConversationsRequest,
  ImportConversationsResult,
  ImportedConversation,
  KnowledgeBase,
  KnowledgeBaseDetails,
  KnowledgeBaseInput,
  KnowledgeBaseList,
  KnowledgeDocument,
  MemoryItem,
  MemoryList,
  MemoryPatch,
  Personalization,
  PersonalizationPatch,
  PromptInput,
  PromptList,
  PromptPatch,
  SavedPrompt,
  SetToolPermissionRequest,
  Space,
  SpaceDetails,
  SpaceFile,
  SpaceInput,
  SpaceList,
  SpacePatch,
  StartAgentRunRequest,
  ToolInfo,
  ToolList,
  ToolSource,
} from '../../../../src/api/contract/index.ts';
import type * as s from '../../../../src/api/worker/http/agents.ts';

describe('agents schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof s.deletedRecordSchema>>().toEqualTypeOf<DeletedRecord>();
    expectTypeOf<z.infer<typeof s.agentRunStepSchema>>().toEqualTypeOf<AgentRunStep>();
    expectTypeOf<z.infer<typeof s.agentRunSchema>>().toEqualTypeOf<AgentRun>();
    expectTypeOf<z.infer<typeof s.agentRunListSchema>>().toEqualTypeOf<AgentRunList>();
    expectTypeOf<z.infer<typeof s.startAgentRunRequestSchema>>().toEqualTypeOf<StartAgentRunRequest>();
    expectTypeOf<z.infer<typeof s.assistantSchema>>().toEqualTypeOf<Assistant>();
    expectTypeOf<z.infer<typeof s.assistantListSchema>>().toEqualTypeOf<AssistantList>();
    expectTypeOf<z.infer<typeof s.assistantInputSchema>>().toEqualTypeOf<AssistantInput>();
    expectTypeOf<z.infer<typeof s.assistantPatchSchema>>().toEqualTypeOf<Readonly<AssistantPatch>>();
    expectTypeOf<z.infer<typeof s.savedPromptSchema>>().toEqualTypeOf<SavedPrompt>();
    expectTypeOf<z.infer<typeof s.promptListSchema>>().toEqualTypeOf<PromptList>();
    expectTypeOf<z.infer<typeof s.promptInputSchema>>().toEqualTypeOf<PromptInput>();
    expectTypeOf<z.infer<typeof s.promptPatchSchema>>().toEqualTypeOf<Readonly<PromptPatch>>();
    expectTypeOf<z.infer<typeof s.memoryItemSchema>>().toEqualTypeOf<MemoryItem>();
    expectTypeOf<z.infer<typeof s.memoryListSchema>>().toEqualTypeOf<MemoryList>();
    expectTypeOf<z.infer<typeof s.memoryPatchSchema>>().toEqualTypeOf<MemoryPatch>();
    expectTypeOf<z.infer<typeof s.clearMemoriesResultSchema>>().toEqualTypeOf<ClearMemoriesResult>();
    expectTypeOf<z.infer<typeof s.personalizationSchema>>().toEqualTypeOf<Personalization>();
    expectTypeOf<z.infer<typeof s.personalizationPatchSchema>>().toEqualTypeOf<Readonly<PersonalizationPatch>>();
    expectTypeOf<z.infer<typeof s.toolSourceSchema>>().toEqualTypeOf<ToolSource>();
    expectTypeOf<z.infer<typeof s.toolInfoSchema>>().toEqualTypeOf<ToolInfo>();
    expectTypeOf<z.infer<typeof s.toolListSchema>>().toEqualTypeOf<ToolList>();
    expectTypeOf<z.infer<typeof s.setToolPermissionRequestSchema>>().toEqualTypeOf<SetToolPermissionRequest>();
    expectTypeOf<z.infer<typeof s.connectorSchema>>().toEqualTypeOf<Connector>();
    expectTypeOf<z.infer<typeof s.connectorListSchema>>().toEqualTypeOf<ConnectorList>();
    expectTypeOf<z.infer<typeof s.connectorDetailsSchema>>().toEqualTypeOf<ConnectorDetails>();
    expectTypeOf<z.infer<typeof s.createConnectorRequestSchema>>().toEqualTypeOf<CreateConnectorRequest>();
    expectTypeOf<z.infer<typeof s.connectorPatchSchema>>().toEqualTypeOf<ConnectorPatch>();
    expectTypeOf<z.infer<typeof s.connectorAuthorizationSchema>>().toEqualTypeOf<ConnectorAuthorization>();
    expectTypeOf<z.infer<typeof s.contextSourceSchema>>().toEqualTypeOf<ContextSource>();
    expectTypeOf<z.infer<typeof s.conversationContextSchema>>().toEqualTypeOf<ConversationContext>();
    expectTypeOf<z.infer<typeof s.conversationContextPatchSchema>>().toEqualTypeOf<ConversationContextPatch>();
    expectTypeOf<z.infer<typeof s.newConversationContextSchema>>().toEqualTypeOf<NewConversationContext>();
    expectTypeOf<z.infer<typeof s.spaceSchema>>().toEqualTypeOf<Space>();
    expectTypeOf<z.infer<typeof s.spaceFileSchema>>().toEqualTypeOf<SpaceFile>();
    expectTypeOf<z.infer<typeof s.spaceDetailsSchema>>().toEqualTypeOf<SpaceDetails>();
    expectTypeOf<z.infer<typeof s.spaceListSchema>>().toEqualTypeOf<SpaceList>();
    expectTypeOf<z.infer<typeof s.spaceInputSchema>>().toEqualTypeOf<SpaceInput>();
    expectTypeOf<z.infer<typeof s.spacePatchSchema>>().toEqualTypeOf<Readonly<SpacePatch>>();
    expectTypeOf<z.infer<typeof s.addUploadRequestSchema>>().toEqualTypeOf<AddUploadRequest>();
    expectTypeOf<z.infer<typeof s.knowledgeDocumentSchema>>().toEqualTypeOf<KnowledgeDocument>();
    expectTypeOf<z.infer<typeof s.knowledgeBaseSchema>>().toEqualTypeOf<KnowledgeBase>();
    expectTypeOf<z.infer<typeof s.knowledgeBaseDetailsSchema>>().toEqualTypeOf<KnowledgeBaseDetails>();
    expectTypeOf<z.infer<typeof s.knowledgeBaseListSchema>>().toEqualTypeOf<KnowledgeBaseList>();
    expectTypeOf<z.infer<typeof s.knowledgeBaseInputSchema>>().toEqualTypeOf<KnowledgeBaseInput>();
    expectTypeOf<z.infer<typeof s.importedConversationSchema>>().toEqualTypeOf<ImportedConversation>();
    expectTypeOf<z.infer<typeof s.importConversationsRequestSchema>>().toEqualTypeOf<ImportConversationsRequest>();
    expectTypeOf<z.infer<typeof s.importConversationsResultSchema>>().toEqualTypeOf<ImportConversationsResult>();
    expectTypeOf<z.infer<typeof s.laneSummarySchema>>().toEqualTypeOf<LaneSummary>();
    expectTypeOf<z.infer<typeof s.laneListSchema>>().toEqualTypeOf<LaneList>();
    expectTypeOf<z.infer<typeof s.codeBlameSchema>>().toEqualTypeOf<CodeBlame>();
    // @gen:schema-types
  });
});
