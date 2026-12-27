/** `@cuckcode/agent-runtime/tools`: the tool shape, per-folder registration and the catalogue. */
export type {
  AgentTool,
  AgentToolContext,
  AgentToolPrepareContext,
  AgentToolResult,
  AnyAgentTool,
  InferOutput,
  StandardSchemaV1,
  ToolSet,
  ToolSetContext,
} from './types.ts';
export { defineTool, defineToolSet } from './types.ts';
export type { FoundTool, ToolCatalogue } from './catalogue.ts';
export { createCatalogue, FIND_TOOLS, TOOL_SETS } from './catalogue.ts';
export {
  createInstructionToolSet,
  createLazyInstructions,
  createModelChoices,
  findSections,
  fitInstruction,
  indexMarker,
  isInstructionPath,
  sectionsOf,
  MAX_SECTION_CHARS,
  type FitOptions,
  type FittedText,
  type InstructionToolAccess,
  type SectionReader,
  cutMarker,
  fileSystemInstructionSource,
  foldersOf,
  hostInstructionSource,
  cutTo,
  instructionBudget,
  instructionSections,
  READ_INSTRUCTIONS_TOOL,
  isAppFolder,
  loadInstructionSet,
  loadInstructions,
  matchesRule,
  parseFrontmatter,
  parseQuickNote,
  quickAdd,
  reachedPaths,
  renderInstructionFile,
  renderInstructions,
  renderOmitted,
  ROOT_FILE_CHARS,
  FILE_CHARS,
  type ConditionalRule,
  type InstructionBoundary,
  type InstructionBoundaryCall,
  type InstructionFile,
  type InstructionFileSystem,
  type InstructionOptions,
  type InstructionSection,
  type InstructionSet,
  type InstructionSource,
  type LazyInstructionOptions,
  type LazyInstructionState,
  type ModelChoice,
  type QuickAddScope,
} from './instructions/index.ts';
export {
  createToolRules,
  type RuleRuling,
  type RuleVerdict,
  type ToolRules,
  type ToolRuleSpecs,
} from './shared/rules.ts';
export { latestTodos, parseTodos, type TodoItem } from './todo/index.ts';
export {
  createImportToolSet,
  type CreatedProjectView,
  type CreateProjectAnswer,
  type ImportAccess,
  type ImportJobView,
  type ImportSource,
  type ImportStartAnswer,
  type ImportStartRequest,
} from './imports/index.ts';
export { createWebToolSet, type WebAccess, type WebAnswer } from './web/index.ts';
export { createSecretsToolSet, type SecretName, type SecretNamesAccess } from './secrets/index.ts';
export {
  createCredentialsToolSet,
  CREDENTIAL_PLACEHOLDER,
  CREDENTIAL_TICKET_VARIABLE,
  type CredentialAccess,
  type CredentialAsk,
  type CredentialExec,
  type CredentialKind,
  type CredentialName,
  type CredentialRefusal,
  type CredentialUse,
  type HttpRequestInput,
} from './credentials/index.ts';
export {
  createInstallToolSet,
  type InstallAccess,
  type InstallAnswer,
  type InstallManager,
  type ToolboxImageInfo,
} from './installs/index.ts';
export {
  createDeployToolSet,
  type DeployAccess,
  type DeployJobInfo,
  type DeployRequestAnswer,
  type DeployWithdrawAnswer,
  type DeployTargetInfo,
} from './deploys/index.ts';
export {
  createPluginStageToolSet,
  type PluginPackageInfo,
  type PluginStageAccess,
  type PluginStageAnswer,
  type PluginStageOptions,
} from './plugin-stage/index.ts';
export {
  AUTOHUB_CALL_TOOL,
  AUTOHUB_FOLDER,
  AUTOHUB_LIST_TOOLS,
  AUTOHUB_STAGE_FRONT_PAGE,
  createAutohubToolSet,
  type AutohubAccess,
  type AutohubAnswer,
  type AutohubCall,
  type AutohubGap,
  type AutohubList,
  type AutohubOffer,
  type AutohubStage,
  type AutohubToolInfo,
  type AutohubToolOptions,
} from './autohub/index.ts';
export {
  createRunsToolSet,
  type RunListing,
  type RunRoleListing,
  type RunRoleRequest,
  type RunStartAnswer,
  type RunsAccess,
} from './runs/index.ts';
export {
  compileInputSchema,
  createWrittenTools,
  EXTENSION as WRITTEN_EXTENSION,
  RUNNER as WRITTEN_RUNNER,
  WRITTEN_LANGUAGES,
  type WrittenLanguage,
  type WrittenToolEntry,
  type WrittenToolOptions,
} from './written/index.ts';
export {
  createScreenshotTools,
  VIEWPORTS,
  type ScreenshotToolOptions,
  type ViewportName,
  type WorkerScreenAnswer,
  type WorkerScreenPort,
} from './screenshots/index.ts';
export {
  BROWSER_ACTIONS,
  consoleLines,
  createBrowserTools,
  helperReply,
  type BrowserAction,
  type BrowserToolOptions,
  type PageNetwork,
  type PageNetworkPort,
} from './browser/index.ts';
export { BROWSER_HELPER_SOURCE, browserHelperPath } from './browser/helper.ts';
export { createFixedBlock, createTurnRetrieval, type SessionMemoryOptions } from './memory/index.ts';
export { createPlanningToolSet } from './planning/index.ts';
export type { PlanningDeps } from './planning/index.ts';
// The git, lanes, tests and agents folders' host extensions (lane CC12): a host attaches each to its ports.
export { attachHostExtension, hostExtension, hostExtensionOf, type HostExtension } from './agents/extension.ts';
export {
  AGENTS,
  type AgentDirectoryListing,
  type AgentListing,
  type AgentsToolPort,
  type ControlResult,
  type SentMessage,
  type SessionControlPort,
  type SessionReading,
  type SessionTurnReading,
  type StartedSession,
  type StoppedSession,
  type WithheldAgents,
} from './agents/index.ts';
export {
  ROOM,
  type ClaimListing,
  type RoomPortResult,
  type RoomPostListing,
  type RoomReadingListing,
  type RoomToolPort,
  SWARM,
  SWARM_MOVE,
  SWARM_TALK,
  type SwarmCommandListing,
  type SwarmInstanceListing,
  type SwarmMoveListing,
  type SwarmMovePort,
  type SwarmReadingListing,
  type SwarmToolPort,
  type SwarmWorkListing,
} from './agents/index.ts';
export { GIT_CONTEXT, type GitToolContext } from './git/index.ts';
export { MERGE, type MergeConflictView, type MergeRequest, type MergeToolPort, type MergeView } from './git/merge.ts';
export { LANES, type LaneListing, type LanesToolPort } from './lanes/index.ts';
export {
  WORKTREES,
  type DeviceTreesView,
  type ProjectTreesView,
  type TreesAnswer,
  type WipeMode,
  type WipeView,
  type WorktreeView,
  type WorktreesToolPort,
} from './worktrees/index.ts';
export { PROGRESS, type ProgressToolPort, type ProgressToolView } from './progress/index.ts';
export { CHECK_BUDGET, type CheckBudgetToolPort, type CheckBudgetToolView } from '../checks/tool.ts';
export {
  CO_EDIT,
  CoEditRefused,
  type CoEditClaimArgs,
  type CoEditClaimListing,
  type CoEditEditArgs,
  type CoEditEventListing,
  type CoEditFileListing,
  type CoEditPort,
  type CoEditReleaseArgs,
} from './co-edit/index.ts';
export { TESTS, type TestJobListing, type TestsToolPort } from './tests/index.ts';
// Round two's runner output (lane HYGIENE, A5.49): summaries, ERROR lines and a log file for long output.
export { RUNNER_OUTPUT, errorLines, fastSample, headAndTail, isLong, type RunnerOutputPort } from './tests/output.ts';
export { shapedTestJob, summaryLineOf } from './tests/run.ts';
export { shapedCommandOutput } from './shell/output.ts';
export {
  CAPABILITY_GAPS_FOLDER,
  REPORT_MISSING_TOOL,
  REPORT_MISSING_TOOL_DESCRIPTION,
  createCapabilityGapsToolSet,
  type CapabilityGapSink,
  type GapReceipt,
  REPORT_ISSUE,
  REPORT_ISSUE_DESCRIPTION,
  REPORT_ISSUE_NOTE,
  type IssueReceipt,
  type IssueReport,
  type IssueSeverity,
  type IssueSink,
} from './capability-gaps/index.ts';
export {
  ASK_LATER,
  ASK_LATER_DESCRIPTION,
  QUESTIONS_FOLDER,
  QUESTION_RULES,
  createQuestionToolSet,
  type QuestionReceipt,
  type QuestionRules,
  type QuestionSink,
} from '../questions/index.ts';
export {
  createPreviewToolSet,
  type BuildSummary,
  type ChoiceProposal,
  type PageSummary,
  type PreviewAccess,
  type PreviewAnswer,
} from './previews/index.ts';
export {
  createSshToolSet,
  networkWriteScreen,
  NETWORK_WRITE_REASON,
  SSH_LEASE_TOOL,
  SSH_WRITE_TOOL,
  type SshAccess,
  type SshAnswer,
  type SshCommandView,
  type SshRefusalCode,
  type SshTargetView,
} from './ssh/index.ts';
export {
  SCHEDULE_CANCEL,
  SCHEDULE_CREATE,
  SCHEDULE_FOLDER,
  SCHEDULE_LIST,
  createScheduleToolSet,
  type SchedulePort,
  type ScheduleSummary,
} from './schedule/index.ts';
// Project folders (A1.21–A1.23): the layout, its tools, the folder gate.
export * from './project-layout/index.ts';
export {
  createMcpServerToolSet,
  initializeRequest as mcpInitializeRequest,
  INITIALIZED as MCP_INITIALIZED,
  MCP_PROTOCOL_VERSION,
  MCP_SERVERS_FOLDER,
  MCP_TOOL_NAME,
  parseCallResult as parseMcpCallResult,
  parseToolsList as parseMcpToolsList,
  rpcError as mcpRpcError,
  toolsCallRequest as mcpToolsCallRequest,
  toolsListRequest as mcpToolsListRequest,
  type McpCallOutput,
  type McpCallRequest,
  type McpServerInfo,
  type McpServersAccess,
  type McpServerToolOptions,
  type McpToolInfo,
} from './mcp-servers/index.ts';
export {
  createTestChangeToolSet,
  PROPOSE_TEST_CHANGE,
  QUALITY_TOOL_FOLDER,
  type TestChangeAccess,
  type TestChangeListing,
  type TestChangeProposal,
} from './tests/propose-change.ts';
export {
  createTestFollowToolSet,
  DECLARE_TEST_UPDATE,
  TEST_FOLLOW_FOLDER,
  type TestFollowAccess,
  type TestFollowAnswer,
  type TestFollowDeclaration,
} from './tests/follow-request.ts';
export {
  COULD_NOT_REPRODUCE,
  createReproToolSet,
  SUBMIT_REPRO,
  type ReproAccess,
  type ReproAnswer,
  type ReproListing,
} from './tests/repro.ts';
// Round two's acceptance list (A5.46): the folder's tools over a host's access, and the file's pure model.
export {
  ACCEPTANCE_FILE,
  applyChange,
  createAcceptanceToolSet,
  criteriaKey,
  EMPTY_ACCEPTANCE,
  MAX_ACCEPTANCE_ITEMS,
  outputTail,
  parseAcceptance,
  parseChange,
  serializeAcceptance,
  SPEC_FILE,
  verifyLine,
  withRun,
  type AcceptanceAccess,
  type AcceptanceChange,
  type AcceptanceEvidence,
  type AcceptanceFile,
  type AcceptanceItem,
  type AcceptanceItemListing,
  type AcceptanceItemState,
  type AcceptanceListing,
  type AcceptanceVerify,
  type MarkPassingAnswer,
  type ProposeAnswer,
} from './acceptance/index.ts';

export {
  createOwnLaneToolSet,
  OWN_LANE_FOLDER,
  WORK_IN_OWN_LANE,
  type OwnLaneAccess,
  type OwnLaneAnswer,
} from './own-lane/index.ts';

export {
  createTimerToolSet,
  TIMERS_FOLDER,
  type TimerAccess,
  type TimerRequest,
  type TimerView,
} from './timers/index.ts';

export {
  CHAT_PANELS,
  createPanelToolSet,
  PANELS_FOLDER,
  PROJECTLESS_PANELS,
  SHOW_PANEL,
  type ChatPanel,
  type PanelAccess,
} from './panels/index.ts';

export {
  createWorkingProjectToolSet,
  WORK_IN_PROJECT,
  WORKING_PROJECT_FOLDER,
  type WorkingProjectAccess,
  type WorkingProjectAnswer,
} from './working-project/index.ts';
