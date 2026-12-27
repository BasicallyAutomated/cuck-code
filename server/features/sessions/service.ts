/**
 * Server-mode agent sessions (A2.3): the code session endpoints of src/api/contract/code.ts over
 * `@cuckcode/agent-runtime`. A turn runs in the server's live registry (./live.ts), never in the request that
 * started it: leaving or refreshing the page does not stop it, and a re-sent reply (the same client id) re-attaches
 * and sees every event once. Modes are clamped to the person's ceiling: a mode above it is REFUSED, a switch takes
 * effect at the next step.
 */
import { withTenant } from '../../core/db/tenancy.ts';
import { modelInstructionsOf, modelInstructionsSection } from '../models/instructions.ts';
import { turnLoopBreaker } from '../supervisor/protections.ts';
import {
  ceilingFor,
  createRuntime,
  SESSION_APPROVALS,
  MODE_CEILING_KEYS,
  ModeRefused,
  offeredToSession,
  withinCeiling,
  type AgentRuntime,
  type AgentSession,
  type CheckpointPort,
  type Mode,
  type ModeCeiling,
  type Clock,
  type ContextSection,
  type JournalPort,
  type ModelPort,
  type Part,
  type RuntimeEvent,
  type Turn,
  type RuntimeOptions,
  type ToolHostPort,
} from '@cuckcode/agent-runtime';
import type { CheckPlan } from '@cuckcode/agent-runtime/checks';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import { SKILLS_FOLDER } from '@cuckcode/agent-runtime/skills';
import {
  attachHostExtension,
  createBrowserTools,
  createScreenshotTools,
  SWARM_MOVE,
  WORKING_PROJECT_FOLDER,
  WORKTREES,
  type StandardSchemaV1,
  type ToolSet,
  type WorkerScreenPort,
} from '@cuckcode/agent-runtime/tools';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import {
  createCrew,
  createSpendMeter,
  explainSubagentModel,
  routeSubagent,
  subagentToolSet,
  workerModelChoice,
  workerTier,
  type LadderRouting,
  type PersonWrote,
  type SpendMeter,
} from '@cuckcode/agent-runtime/subagents';

import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import {
  AUTO_MODEL_ID,
  type CheckpointPart,
  type CodeEffort,
  type MessagePart,
  type PermissionRequestPart,
  type StreamEvent,
} from '../../../src/api/contract/index.ts';
import { canOnServer, type Principal } from '../../core/auth/principal.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { maySeeSessionsOf } from './session-access.ts';
import { workerLanes } from './worker-lanes.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { credentialRedaction } from '../credentials/broker.ts';
import { deploysOf } from '../deploys/local.ts';
import { deploySessionSeams } from '../deploys/local-gate.ts';
import type { AppServices } from '../../core/module.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { removeChatFolders } from './engine-files.ts';
import {
  callsThroughAccounts,
  hostingOf,
  lazyToolHost,
  onWorkerLease,
  personReviewerGuidance,
  reviewerFor,
  turnHost,
} from './hosting.ts';
import { reviewContextFor } from './review-context.ts';
import { sessionTestsWiring, type SessionTestsWiring } from './wiring.ts';
import { sessionChecks, subagentChecksOf, type SessionChecks } from './session-checks.ts';
import { sessionVerifier, type SessionVerifier } from './session-verifier.ts';
import { recordSessionWorkflow, sessionWorkflowOf } from './workflow-of.ts';
import { sessionCoEdit, type SessionCoEdit } from './co-edit-wiring.ts';
import { coEditingOf } from '../co-editing/workspace.ts';
import { editReview } from './edits.ts';
import { reviewingToolHost } from './review.ts';
import { turnNotesFor } from './turn-notes.ts';
import { sessionTurnContext, type SessionTurnContext } from './turn-context.ts';
import { withPictures } from '../chat/projectless-pictures.ts';
import { liveTurnsOf } from './live.ts';
import { steersOf } from './steers.ts';
import { liveModeSwitched, sessionPlanExitMode } from './claude-live-mode.ts';
import { refuseTurnWhileInTerminal } from './terminal/registry.ts';
import { CREW_LIMIT, crewsOf, labelledAsk, sharedToolHost } from './crew.ts';
import { claudeSubagentsFor, crewOnClaudeCode } from './crew-on-claude-code.ts';
import { crossProjectPort } from '../code/cross-project/crew.ts';
import { frontierCapOf, workerToolsFor } from './worker-models.ts';
import { runStartsOf } from './run-starts.ts';
import { asOwner, pgSessionStore, type SessionOwner } from './store.ts';
import { savedChoiceOver, sessionChoiceOf } from './choice.ts';
import { clientToolHost, toolHostKindOf } from './client-host.ts';
import { restoreTo, snapshotting } from './restore.ts';
import { harnessFilesFor, sessionHarness, type HarnessFiles } from '../knowledge/files.ts';
import { inReplyLedger } from './reply-ledger.ts';
import { foldRecorded } from './reply-snapshot.ts';
import { sessionTitleFrom, streamEventsOf, UNTITLED_SESSION, type ReplyStreamState } from './view.ts';
import { laneSessionWiring, type LaneSessionWiring } from '../lanes/session-tools.ts';
import { mergeBackOf } from '../lanes/merge-back.ts';
import { instructionSections, isCodeSandboxHost, messageChoice, writtenToolsOf } from '../tools/session.ts';
import { instructionToolSet, turnInstructions, type TurnInstructions } from './instructions.ts';
import { sessionExtensions } from '../tools/extensions.ts';
import { governedWebToolSets } from '../tools/index.ts';
import { mcpServerToolSets } from '../mcp-servers/access.ts';
import { createEvaluationsToolSet, routingStatsAccess } from '../evaluations/tool.ts';
import { createKnowledgeToolSet, knowledgeIndexAccess, knowledgeSearchAccess } from '../knowledge-bases/tool.ts';
import { ladderMenu, ladderRoutingFor } from './ladder.ts';
import type { DecisionPort } from '@cuckcode/model-routing';
import { decisionWiringFor } from '../models/decision.ts';
import { mainTurnEnded, routeMainTurn, withoutAuto } from './main-route.ts';
import { localEngineOf, type LocalEngine } from '../engine/local.ts';
import { promptBypassed, promptsFileApprovals } from './local-approvals.ts';
import { localSlotsOf, waitForLocalSlot } from './local-slots.ts';
import { answerPermission, waitForPerson, type PromptFiling } from './person-answer.ts';
import { swarmCoordinationOf } from '../swarm/module.ts';
import { runsOnOf, startOnPeer, swarmMovePort } from './runs-on.ts';
import {
  claudeEngineOf,
  claudeWaterfallOf,
  modelRunsOnClaude,
  startOnClaudeCode,
  waterfallNotice,
} from './on-claude-code.ts';
import { machineRunsOnOf } from './on-machine.ts';
import { harnessTurnOf, sessionHarnessOf } from './on-harness.ts';
import { refuseTurnWhileTripped, trackHarnessTurn } from '../spend-tripwire/hold.ts';
import { arrivalNotesOf, arriveForTurn } from './arrival.ts';
import { noteFolderEdits } from './folder-edits.ts';
import { machineScreenOf, machinesToolPortOf } from '../machines/module.ts';
import { actorFor } from '../machines/service.ts';
import { pageNetworkFor } from './page-network.ts';
import { machinesOffFor } from './limits.ts';
import { lendable, lendTools, lentToolsPrompt, type EngineRunToolsFor } from './engine-run-tools.ts';
import { worktreesToolPortOf } from '../machines/worktrees-tool-port.ts';

export { answerPermission };
import { sessionMemoryFor } from '../memory/session.ts';
import type { EngineTurnFile } from './claude-turn.ts';
import { localTurnPieces } from './local-hosting.ts';
import { schedulePortFor } from '../schedules/tool-port.ts';
import { testsFirstWiring } from '../tests-first/access.ts';
import { projectSwitches, qualityHooksFor } from '../quality/wiring.ts';
import { switchedOn } from '@cuckcode/agent-runtime/quality';
import { startContextSections, withStartContext } from './start-context.ts';
import { turnPlaceOf, workingProjectOf, workingSection, type WorkingProject } from './working-project.ts';
import { personTimeZone } from '../settings/module.ts';
import { personTimeNote } from '../../core/time-zone.ts';
import { relatedProjectsSection } from '../code/cross-project/related.ts';
import { refuseOutsideEngine } from './outside-engines.ts';
import {
  isChatsContainer,
  PROJECTLESS_PROFILE,
  PROJECTLESS_SECTION,
  projectlessToolSets,
} from './projectless-runtime.ts';

/** How long one delivery to a Claude Code run may take (its hook waits on it between two steps). */
const DELIVERY_TIMEOUT_MS = 8_000;

/** No model picked: the router's choice (what a session without a model choice hook gets). */
const NO_MODEL_CHOICE = { modelId: null, effort: null } as const;

export const ownerOf = (principal: Principal): SessionOwner => ({
  userId: principal.userId,
  orgId: principal.org?.id ?? null,
});

/**
 * The person's ceiling, lowered by the lane the session works in (A2.4, `ceilingFor`). Auto is the server's person
 * grant `code.mode.auto`; Bypass is `code.mode.bypass`, whose holder may also pick Auto. Neither: Auto-edit.
 */
export function ceilingOf(principal: Principal, lane: Mode | null = null): ModeCeiling {
  const bypass = canOnServer(principal, 'code.mode.bypass');
  const auto = bypass || canOnServer(principal, 'code.mode.auto');
  return ceilingFor({
    has: (key) => (key === MODE_CEILING_KEYS.bypass ? bypass : key === MODE_CEILING_KEYS.auto ? auto : false),
    lane,
  });
}

/** The mode of the open lane `sessionId` works in (a lane's workers name it), or null (./../lanes/workspace.ts). */
const laneModeOf = async (services: AppServices, session: AgentSession): Promise<Mode | null> =>
  (await laneWorkspacesOf(services).laneOfSession(session.projectId, session.id))?.mode ?? null;

/** The session's ceiling now: the person's, lowered by its lane's mode. */
export const sessionCeiling = async (
  services: AppServices,
  principal: Principal,
  session: AgentSession,
): Promise<ModeCeiling> => ceilingOf(principal, await laneModeOf(services, session));

const refusal = (mode: Mode, ceiling: ModeCeiling): string =>
  ceiling.reason === 'lane'
    ? `The ${mode} mode is above this session's lane (its mode is ${ceiling.max}).`
    : `The ${mode} mode is above your ceiling (${ceiling.max}).`;

const jsonSchemaOf = (schema: StandardSchemaV1): Readonly<Record<string, unknown>> => {
  try {
    return z.toJSONSchema(schema as unknown as z.ZodType);
  } catch {
    return { type: 'object' };
  }
};

/** What one reply's runtime adds (A2.9, A2.17): its project's instruction files and the message's model and effort. */
interface TurnExtras {
  readonly projectId: string;
  readonly choice: { readonly modelId?: string; readonly effort?: CodeEffort };
  /**
   * The tool host the turn's tools run on when it is not the hub's own (client-hosted, a worker lease, an SSH
   * machine): its instruction files are read through it, from the checkout the tools act on (./instructions.ts).
   */
  readonly instructionHost?: ToolHostPort | null;
}

function clockOf(services: AppServices): Clock {
  return {
    now: () => services.now().getTime(),
    sleep: (ms, signal) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
          },
          { once: true },
        );
      }),
  };
}

type Boundary = NonNullable<RuntimeOptions['boundary']>;

/** A worker's step boundary hands it its parent's messages sent while it ran, then what `base` has. */
function withParentMessages(services: AppServices, base: Boundary | undefined): Boundary {
  return async (session, signal, after) => {
    const fromParent = session.subagent === null ? [] : (crewsOf(services).crewOf(session.id)?.inbox(session.id) ?? []);
    const rest = base === undefined ? [] : await base(session, signal, after);
    return fromParent.length === 0 ? rest : [...fromParent, ...rest];
  };
}

/** How often a wait_for_subagent looks whether the person wrote to its session meanwhile. */
const PERSON_WROTE_POLL_MS = 1_000;

/**
 * A wait_for_subagent gives its caller back when the person writes to the session (backlog
 * force-task-to-background-after-the-fact): resolves once a message of theirs waits for the running reply (./steers.ts;
 * on Claude Code, one handed to it and not yet taken). The workers go on.
 */
function personWroteFor(services: AppServices): PersonWrote {
  return (sessionId, signal) =>
    new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (steersOf(services).pending(sessionId).length === 0) return;
        clearInterval(timer);
        resolve();
      }, PERSON_WROTE_POLL_MS);
      timer.unref();
      signal.addEventListener(
        'abort',
        () => {
          clearInterval(timer);
        },
        { once: true },
      );
    });
}

/** A reply's crew wiring (A2.6): its model calls metered, and the subagent tools over the session crews. */
interface CrewWiring {
  readonly meter: SpendMeter;
  readonly tools: ToolSet;
}

/**
 * A crew's children in another project the person can see (`start_subagent` with `project`,
 * ../code/cross-project/crew.ts): each runs on that project's own runtime, metered by this reply's crew.
 */
const otherProjects = (services: AppServices, principal: Principal, wiring: CrewWiring) =>
  crossProjectPort(services, principal, ceilingOf(principal).max, (projectId, host, harness) =>
    runtimeFor(services, principal, host, { crew: wiring, extras: { projectId, choice: {} }, harness }),
  );

/** What a runtime is wired with beyond its host; each absent part is simply not there. */
interface TurnWiring {
  readonly lanes?: LaneSessionWiring | null;
  readonly crew?: CrewWiring | null;
  readonly extras?: TurnExtras | null;
  readonly harness?: HarnessFiles | null;
  /** The reply's routing ladder (A2.39): its subagents' entries, and the model and effort their calls ask for. */
  readonly ladder?: LadderRouting | null;
  /** The session's background tests and its beaten lease (A2.29, A3.27; ./wiring.ts). */
  readonly tests?: SessionTestsWiring | null;
  /** The turn journal (A2.2): local mode's in-process engine (../engine/local.ts); absent: none. */
  readonly journal?: JournalPort | null;
  /** The check budget (A2b.16; ./session-checks.ts): the decorated reviewer and the `checks` folder. */
  readonly checks?: SessionChecks | null;
  /** Co-editing (A4g.9; ./co-edit-wiring.ts): the `co-edit` folder. */
  readonly coEdit?: SessionCoEdit | null;
  /** The done verifier over the project's definition, on the check budget (A2b.16; ./session-verifier.ts). */
  readonly verifier?: SessionVerifier | null;
  /** An assistant chat's turn (../chat/agent.ts): the chat's own context, memory switch, branch and payer. */
  readonly chat?: ChatTurnWiring | null;
  /**
   * False: no reviewer model (`auto` asks the person instead, the gate failing closed). A Claude Code run's lent tools
   * (./engine-run-tools.ts): a session on a Claude account calls no model on the API pools by itself.
   */
  readonly reviewer?: boolean;
  /**
   * A projectless chat's turn (./projectless-runtime.ts): its profile's folders, no tool host, no instruction files,
   * and of the server's own sets only those that need no project.
   */
  readonly projectless?: boolean;
  /**
   * A chat with no project working in a project (./working-project.ts): the turn is that project's (its session reads
   * with that project's id) and its context says where it works and that it can move.
   */
  readonly working?: WorkingProject | null;
  /**
   * The session's own chat settings (./turn-context.ts: its memory switch, its knowledge bases), for a turn that is no
   * Chat-tab reply (a chat's wiring brings its own). Absent: nothing added.
   */
  readonly context?: SessionTurnContext | null;
}

/**
 * What an assistant chat adds to the turn of the session its replies run in (../chat/agent.ts): the chat is the same
 * agent as a Code session (the same catalogue, modes, approvals and machines), with the chat's own pieces on top.
 */
export interface ChatTurnWiring {
  /** The chat's opening sections (the person's personalization, the chat's knowledge passages), after the session's. */
  readonly sections: (signal: AbortSignal) => Promise<readonly ContextSection[]>;
  /** False: no memory in this turn (the chat or the account turned it off, or the chat is temporary). */
  readonly memory: boolean;
  /**
   * The turns of the session that are NOT on the chat's shown branch (an older version of a regenerated reply, a
   * reply to an edited message): left out of the history the turn is built from, so the model reads the branch the
   * person sees.
   */
  readonly offBranch: ReadonlySet<string>;
  /** Who pays (the chat's own ledger feature, the app default pool): replaces the hosting's model port. */
  readonly model: ModelPort;
  /**
   * The files the person attached to the message, when there are any: `files` for a turn on Claude Code (pictures as
   * image blocks, the rest in a folder outside the project: ./claude-turn.ts), `agentInput` for any other turn (the
   * words with each file put in the chat's folder and named: ../chat/agent.ts › `turnInput`). Absent: none.
   */
  readonly attachments?: {
    readonly files: readonly EngineTurnFile[];
    readonly agentInput: () => Promise<string>;
  };
}

/**
 * A reply's opening sections: the working policy (A4g.14), the project's instruction files (A2.17: the root's, the
 * focus folder's and its ancestors', from the checkout the tools act on), its documents (A2b.2).
 */
function turnSections(
  services: AppServices,
  principal: Principal,
  extras: TurnExtras | null,
  instructions: TurnInstructions | null,
): ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined {
  if (extras === null || instructions === null) return undefined;
  const hosting = hostingOf(services);
  const testPolicy = hosting.testPolicy;
  const documents = hosting.documents?.(principal) ?? null;
  return async (session, signal) => {
    // The working policy (A4g.14) is always first, with or without instruction files.
    const files = instructionSections(
      () => instructions.open(signal),
      services.config.APP_FOLDER,
      testPolicy === undefined ? undefined : () => testPolicy(principal, extras.projectId),
      { startDir: () => instructions.startDir(session.id), budgetChars: instructions.budgetChars },
    );
    // The projects this one is linked to (settings.relatedProjects): what they are and what is happening in them.
    const relatedIds = (await hosting.relatedProjects?.(principal, extras.projectId).catch(() => [])) ?? [];
    const related =
      relatedIds.length === 0
        ? null
        : await relatedProjectsSection(services, principal, extras.projectId, relatedIds).catch(() => null);
    // Where this session works and who else works here (./arrival.ts), decided before the turn started.
    return [
      ...(await files()),
      ...arrivalNotesOf(services, session.id),
      ...((await documents?.(session)) ?? []),
      ...(related === null ? [] : [related]),
    ];
  };
}

/**
 * The person's time first, in every turn of theirs (2026-12-12): their zone and
 * the time now there (../../core/time-zone.ts), so the agent answers in their time, not the server's UTC. A person
 * whose page never told their zone gets nothing added.
 */
function withPersonTime(
  services: AppServices,
  principal: Principal,
  sections: ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined,
): (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]> {
  return async (session, signal) => {
    const zone = await personTimeZone(services.db, principal.userId);
    const rest = (await sections?.(session, signal)) ?? [];
    if (zone === null) return rest;
    const time: ContextSection = { kind: 'instructions', label: 'Time', text: personTimeNote(zone, services.now()) };
    return [time, ...rest];
  };
}

/** A chat working in a project: where it works first, then the project's sections. */
function withWorkingSection(
  sections: ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined,
  working: WorkingProject | null,
): ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined {
  if (working === null) return sections;
  return async (session, signal) => [workingSection(working), ...((await sections?.(session, signal)) ?? [])];
}

/** The turn's sections with a chat's after them (none: the turn's as they are). */
function withChatSections(
  sections: ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined,
  chat: Pick<ChatTurnWiring, 'sections'> | null,
): ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined {
  if (chat === null) return sections;
  return async (session, signal) => [...((await sections?.(session, signal)) ?? []), ...(await chat.sections(signal))];
}

/** A runtime and what it was built from (an engine run's hub wiring serves these: ../engine/hub/wiring.ts). */
interface BuiltRuntime {
  readonly runtime: AgentRuntime;
  readonly ports: RuntimePorts;
  readonly options: RuntimeOptions;
  /** The folders of its host tool sets (beside the profile's). */
  readonly folders: readonly string[];
}

export function runtimeFor(
  services: AppServices,
  principal: Principal,
  toolHost: (ToolHostPort & { readonly checkpoints?: CheckpointPort | null }) | null,
  wiring: TurnWiring = {},
): AgentRuntime {
  return buildRuntime(services, principal, toolHost, wiring).runtime;
}

/** Auto's reviewer decision model (optional, Lab › Models), opened once per reply on the first review. */
function reviewerDecision(services: AppServices, principal: Principal) {
  let wiring: Promise<{ readonly port: DecisionPort; readonly threshold: number } | null> | null = null;
  return () => (wiring ??= decisionWiringFor(services, principal).then((wired) => wired.reviewer));
}

/**
 * The worker screen of `userId`'s leases, looked up at each capture: the machines module's port once it is ready,
 * none before (a session built before then still offers `screenshot_page`, and `screen: true` says it has no lease).
 */
function lazyWorkerScreen(services: AppServices, userId: string): WorkerScreenPort {
  return {
    capture: (sessionId, order) =>
      machineScreenOf(services, userId)?.capture(sessionId, order) ?? Promise.resolve(null),
  };
}

function buildRuntime(
  services: AppServices,
  principal: Principal,
  toolHost: (ToolHostPort & { readonly checkpoints?: CheckpointPort | null }) | null,
  wiring: TurnWiring = {},
): BuiltRuntime {
  const {
    lanes = null,
    crew = null,
    extras = null,
    harness = null,
    ladder = null,
    tests = null,
    journal = null,
    checks = null,
    coEdit = null,
    verifier = null,
    chat = null,
    reviewer: withReviewer = true,
    projectless = false,
    working = null,
    context = null,
  } = wiring;
  // A Chat-tab reply's settings, else the session's own (./turn-context.ts).
  const settings = chat ?? context;
  const hosting = hostingOf(services);
  // A projectless chat has no folder: no tool host whatever the caller passed, and its own profile.
  const host = projectless ? null : toolHost;
  const profile = projectless ? PROJECTLESS_PROFILE : CODE_PROFILE;
  const fixedChoice = extras === null ? () => NO_MODEL_CHOICE : messageChoice(extras.choice);
  // A projectless chat's pictures reach the model as image blocks (it has no folder to open them from): a chat's own
  // port does this already (../chat/agent.ts); a session's message with pictures (./send-attachments.ts) the same way.
  const orgId = principal.org?.id;
  const model =
    chat?.model ??
    (projectless && orgId !== undefined
      ? withPictures(services, orgId, hosting.model(principal))
      : hosting.model(principal));
  // What local mode has of the pieces below: only those whose modules run there (./local-hosting.ts).
  const pieces = localTurnPieces(services);
  const written = pieces.writtenTools && !projectless ? writtenToolsOf(services) : null;
  // Skills, hooks and the tool library (A5.1, A5.2, A5.6): ../tools/extensions.ts. A project's own, so none in a chat.
  const extensions = pieces.extensions && !projectless ? sessionExtensions(services, principal) : null;
  // Shared memory (A2.18, L.5): the fixed block, per-turn retrieval and the four memory tools; none without the module.
  // A chat with memory off (its switch, the account's, a temporary chat) gets none of it: no block, no recall, no tools.
  const memory = settings?.memory === false ? null : sessionMemoryFor(services, principal);
  // The instruction files at the start and, at each step boundary, those of the folders the work reaches (lazy).
  const instructions =
    extras === null || projectless
      ? null
      : turnInstructions(services, principal, ownerOf(principal), {
          projectId: extras.projectId,
          ...(extras.choice.modelId === undefined ? {} : { modelId: extras.choice.modelId }),
          host: extras.instructionHost ?? null,
        });
  // The server's own folders for this person (../tools/index.ts › serverToolSets), then a test's, then the crew's.
  const codeToolSets = [
    ...(written === null ? [] : [written.toolset]),
    // Web search and page reads under the blocks, on the data trail (A2.13, A4b.4); none without a search provider.
    ...(pieces.webTools ? governedWebToolSets(services, principal) : []),
    // Outside MCP servers the project enabled and its organisation allows (A5.3): run in its sandbox, gated per call.
    ...(pieces.mcpServers ? mcpServerToolSets(services, principal) : []),
    // Learned routing for the agent to read (A4b.10): each entry's success per task kind, where a kind starts.
    ...(pieces.routingStats ? [createEvaluationsToolSet(routingStatsAccess(services, principal))] : []),
    // The knowledge bases linked to the session's project and its project index (the system-aware tools: systems,
    // symbols, what touches what), read-only and inside the untrusted envelope.
    ...(pieces.knowledgeBases
      ? [createKnowledgeToolSet(knowledgeSearchAccess(services, principal), knowledgeIndexAccess(services, principal))]
      : []),
    ...(hosting.toolSets?.(principal) ?? []),
    ...(hosting.extraToolSets ?? []),
    ...(crew === null ? [] : [crew.tools]),
    // `read_instructions` (D15): one section of an instruction file given in part, through the loader's source.
    ...(instructions === null ? [] : [instructionToolSet(services, instructions)]),
    // `screenshot_page` (A2c.2, A3.23): a page in the project's sandbox, or with `screen: true` the screen of the worker
    // the session holds a lease on (a game, a TV's dashboard on an AutoHUB agent). The browser tools (2026-11-29): a
    // page kept open and used (click, type, keys, frames). Both in every project session: a model that is never
    // offered them says it has no browser. A page's requests go through the project's egress proxy (./page-network.ts).
    ...(() => {
      const network = pageNetworkFor(services, principal);
      return [
        createScreenshotTools({
          isSandboxHost: isCodeSandboxHost,
          workerScreen: lazyWorkerScreen(services, principal.userId),
          appFolder: services.config.APP_FOLDER,
          ...(network === undefined ? {} : { network }),
        }),
        createBrowserTools({
          isSandboxHost: isCodeSandboxHost,
          appFolder: services.config.APP_FOLDER,
          ...(network === undefined ? {} : { network }),
        }),
      ];
    })(),
  ];
  // `work_in_project` is a Chat-tab chat's (one with no project, or working in one: ./working-project.ts), never a
  // project's own chat's.
  const extraToolSets = projectless
    ? projectlessToolSets(codeToolSets)
    : working === null
      ? codeToolSets.filter((set) => set.folder !== WORKING_PROJECT_FOLDER)
      : codeToolSets;
  const stored = pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID });
  // A chat working in a project reads as that project's (its tools act there); its workers are made in it too.
  const owned: typeof stored =
    working === null
      ? stored
      : {
          ...stored,
          getSession: async (sessionId) => {
            const found = await stored.getSession(sessionId);
            if (found?.parentId !== null) return found;
            return { ...found, projectId: working.id };
          },
        };
  // A chat's turn reads the branch the person sees: the turns of other branches leave its history.
  const store: typeof owned =
    chat === null || chat.offBranch.size === 0
      ? owned
      : {
          ...owned,
          listTurns: async (sessionId, options) =>
            (await owned.listTurns(sessionId, { limit: options.limit + chat.offBranch.size }))
              .filter((turn) => !chat.offBranch.has(turn.id))
              .slice(-options.limit),
        };
  const ports: Parameters<typeof createRuntime>[0] = {
    model: crew === null ? model : crew.meter.wrap(model),
    toolHost: host,
    // The project's tripwires are its accepted ones in the project data folder's `knowledge/tripwires.json` (A2.27).
    sessions:
      harness === null
        ? store
        : {
            ...store,
            listTripwires: (projectId) =>
              harness.knowledge.activeTripwires(projectId, new AbortController().signal).catch(() => []),
          },
    memory: memory?.port ?? null,
    // A2b.16: a reviewer the task's plan skips asks the person instead, never allows.
    // The person's own reviewer rules ride after the fixed ones (Settings › Personalization); the screens stay first.
    reviewer: withReviewer
      ? ((reviewer) => (checks === null ? reviewer : checks.reviewer(reviewer)))(
          reviewerFor(
            model,
            personReviewerGuidance(services, principal),
            reviewerDecision(services, principal),
            reviewContextFor(services, principal, store),
          ),
        )
      : null,
    // "Allow this kind for the rest of the session" and the reviewer's earlier allows, by shape (the gate's memory).
    approvals: SESSION_APPROVALS,
    ledger: null,
    placement: null,
    git: null,
    checkpoints: host?.checkpoints ?? null,
    clock: clockOf(services),
    newId: randomUUID,
    ...(extensions === null ? {} : { hooks: extensions.hooks }),
    // Scheduled runs (A5.5): the schedule tools come from this port.
    ...(pieces.schedules ? { schedules: schedulePortFor(services, principal) } : {}),
    // Credentials (2026-11-24): every tool result is scrubbed of the person's credential values at the loop's
    // result boundary, whichever tool returned it (../credentials/broker.ts › credentialRedaction).
    ...(moduleRuns(services, 'credentials')
      ? {
          scrubResult: async () => {
            const registry = await credentialRedaction(services, principal).redactor();
            return (text: string) => registry.scrub(text);
          },
        }
      : {}),
  };
  // Lanes and agents talking (A2.21, A2.23): the session's tools, and its inbox at every step boundary.
  lanes?.attach(ports);
  tests?.attach(ports);
  checks?.attach(ports);
  coEdit?.attach(ports);
  // L.23: in a LAN swarm the session may move itself to a paired peer's engine (`move_session_to_peer`, gated by its
  // mode like any action that runs things), on the same path as the person's Runs on control.
  if (swarmCoordinationOf(services) !== undefined)
    attachHostExtension(ports, SWARM_MOVE, swarmMovePort(services, principal));
  // The machines this person may use (`list_machines`) and one command on one (`run_on_machine`, gated by the
  // session's mode like any command): the optional `machines` member the folder reads until RuntimePorts names it.
  // With memory, each answer carries that machine's notes (its profile and quirks: ../memory/session.ts, 2b).
  const machinesPort = machinesToolPortOf(services, actorFor(principal), {
    offFor: machinesOffFor(services, { userId: principal.userId, orgId: principal.org?.id ?? null }),
  });
  if (machinesPort !== undefined)
    Reflect.set(ports, 'machines', memory === null ? machinesPort : memory.withMachineMemory(machinesPort));
  // Devices D8: the person's working trees (`list_worktrees`) and wiping one (`wipe_worktree`, gated by the session's
  // mode like any action that deletes); none until the machines module registered the trees' operations.
  const worktreesPort = worktreesToolPortOf(services, principal);
  if (worktreesPort !== undefined) attachHostExtension(ports, WORKTREES, worktreesPort);
  // Round two (A5.42): the starting context's composed slots after the session's own sections, and the quality seams
  // the loop asks (server/features/quality/wiring.ts); with every switch off, neither adds or changes anything.
  const sections = withPersonTime(
    services,
    principal,
    withChatSections(
      projectless
        ? () => Promise.resolve([PROJECTLESS_SECTION])
        : withWorkingSection(
            withStartContext(
              turnSections(services, principal, extras, instructions),
              startContextSections(services, principal),
            ),
            working,
          ),
      settings,
    ),
  );
  const options: RuntimeOptions = {
    jsonSchemaOf,
    extraToolSets,
    sessionTools: (sessionId) => [
      ...(written?.sessionTools(sessionId) ?? []),
      ...(extensions?.sessionTools(sessionId) ?? []),
    ],
    ...(extensions === null ? {} : { skills: extensions.skills }),
    ...(memory === null ? {} : { retrieve: memory.retrieve }),
    // Extra instructions the person set for a model (Lab › Models, ../models/instructions.ts): the turn's model's are
    // added to its system prompt.
    modelInstructions: async (modelId: string) => {
      const text = await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
        modelInstructionsOf(db, principal.org?.id ?? null, modelId),
      );
      return text === null ? null : modelInstructionsSection(modelId, text);
    },
    // Every turn has sections now (the person's time leads them, `withPersonTime`).
    sections: extensions === null ? sections : extensions.sections(sections),
    // A2.2: local mode's in-process engine journals every step boundary (resumed after a crash, paused by a drain).
    ...(journal === null ? {} : { journal }),
    // The lanes' messages and (D.7) a deploy's outcome for the model, at each step boundary; for a worker, first
    // what its parent sent it while it ran (message_subagent, ./crew.ts).
    boundary: withParentMessages(
      services,
      moduleRuns(services, 'deploys') ? deploysOf(services).notes().boundary(lanes?.boundary) : lanes?.boundary,
    ),
    // Steering (./steers.ts): the person's messages sent while the turn runs land before its next model call, once.
    steers: (session: AgentSession, atStep: number) =>
      Promise.resolve(
        steersOf(services)
          .take(session.id, atStep)
          .map(({ id, text }) => ({ id, text })),
      ),
    // A2.32/A2.33: a subagent's calls ask for the tier of its routing record (the reason its card shows); with the
    // ladder (A2.39), its entry's tier, and its entry's model and effort below. Parent by request: a worker the parent
    // named a model for (or escalated to) asks for that model and tier first, and the ladder never moves it.
    tier: (session) =>
      session.subagent === null
        ? null
        : (workerTier(session) ?? ladder?.tier(session) ?? routeSubagent(session.subagent).request),
    ...(extras === null
      ? ladder === null
        ? { modelChoice: (session: AgentSession) => workerModelChoice(session) ?? NO_MODEL_CHOICE }
        : { modelChoice: (session: AgentSession) => workerModelChoice(session) ?? ladder.modelChoice(session) }
      : {
          modelChoice: (session: AgentSession) => workerModelChoice(session) ?? fixedChoice(),
        }),
    ...(instructions === null ? {} : { instructions: instructions.boundary }),
    quality: qualityHooksFor(services, principal),
    // A repeated call gets a note naming the next action, then a held step or the turn's end; long reasoning that
    // changes nothing lowers the effort for a step or two (agent-runtime's loop/loop-breaker.ts). Read at each turn:
    // the project's loop and thought-loop protections turn either half off (../supervisor/protections.ts).
    loopBreaker: turnLoopBreaker(services, principal),
    // Plans in the project data folder's `plans/`, the accepted invariants and the tripwires' text (A2.24, A2.27, A2.28).
    ...(harness === null
      ? {}
      : { harness: { ...sessionHarness(services, harness), ...(verifier === null ? {} : { verifier }) } }),
  };
  const runtime = createRuntime(ports, profile, options);
  written?.setReserved(runtime.catalogue.tools.map((tool) => tool.name));
  const folders = [...extraToolSets.map((set) => set.folder), ...(extensions === null ? [] : [SKILLS_FOLDER])];
  return { runtime, ports, options, folders };
}

/**
 * The tools a turn of `principal`'s sessions is offered (the profile's folders and the host's own sets), as the chat's
 * tools menu lists them: what an assistant chat's agent can do, honestly.
 */
export function agentToolsFor(
  services: AppServices,
  principal: Principal,
  projectless = false,
): readonly { readonly name: string; readonly description: string }[] {
  const built = buildRuntime(services, principal, null, { projectless });
  return built.runtime.catalogue
    .forFolders([...built.runtime.profile.toolFolders, ...built.folders])
    .map((tool) => ({ name: tool.name, description: tool.description }));
}

/**
 * What a Claude Code run of a session is lent of this app's own agent (./engine-run-tools.ts): the runtime a reply of
 * the agent would get in that session (its host opened only when a tool needs it; for the reply's own run its
 * coordination directory, lanes and swarm, background tests and a crew whose members run on Claude Code as the same
 * account), with no reviewer model, and its tools minus what Claude Code does itself, each through the session's gate.
 */
export function engineRunToolsFor(services: AppServices, principal: Principal): EngineRunToolsFor {
  const self: EngineRunToolsFor = async (request) => {
    const hosting = hostingOf(services);
    const owner = ownerOf(principal);
    const { session, root } = request;
    // A projectless chat's run (its own empty folder, ./engine-files.ts): no tool host, lanes, tests or project files,
    // and a crew that runs on this app's agent (its members have no folder either). One working in a project comes
    // here as that project's (./on-claude-code.ts › turnPlaceOf), and keeps `work_in_project`.
    const projectless = await isChatsContainer(services, root.projectId);
    const working = projectless || root.parentId !== null ? null : await workingProjectOf(services, principal, root.id);
    // The model the run is on, kept with each file it writes (./folder-edits.ts › writerOf).
    const runModel = (): string | null => request.parentModel?.() ?? null;
    const host = lazyToolHost(
      () => turnHost(services, hosting, principal, root.projectId, session.id, runModel),
      session.id,
    );
    // A projectless chat's run joins the directory too (list_agents, send_message, the waiting messages at each step):
    // it has no lanes or project room (../lanes/session-tools.ts).
    const lanes = request.reply ? await laneSessionWiring(services, principal, session, { projectless }) : null;
    const tests =
      request.reply && !projectless
        ? sessionTestsWiring(services, session.id, hosting.tests?.(principal, session) ?? null)
        : null;
    const crews = crewsOf(services);
    let crew: CrewWiring | null = null;
    if (request.reply) {
      const ladder = await ladderRoutingFor(services, principal, session, hosting.model(principal), {
        apiGate: callsThroughAccounts(services),
      });
      const wiring: CrewWiring = {
        meter: createSpendMeter(),
        // Parent by request (./worker-models.ts): the run may name a worker's model, follow it up and escalate.
        tools: subagentToolSet(
          (id, subagentId) => crews.crewOf(id, subagentId),
          ladderMenu(ladder),
          workerToolsFor(services, principal, root.projectId, request.task),
          // Its members run as Claude Code unless the run names a model or asks for harness cuck-code (below).
          projectless ? null : await claudeSubagentsFor(services, owner, root.projectId, true, root.id),
          personWroteFor(services),
        ),
      };
      crew = wiring;
      // A2.6 on a Claude account: the members run as Claude Code on the project's account (./crew-on-claude-code.ts),
      // each lent these tools too (as a crew member: no lanes or crew of its own).
      crews.attach(
        session,
        owner,
        createCrew({
          runtime: projectless
            ? runtimeFor(services, principal, null, { crew: wiring, ladder, projectless })
            : crewOnClaudeCode(
                services,
                principal,
                session,
                request.runKey,
                runtimeFor(services, principal, sharedToolHost(host), { crew: wiring, ladder, reviewer: false }),
                // A Claude Code session's crew runs on Claude Code unless its parent named another model.
                { runTools: self, byDefault: true },
              ),
          projects: otherProjects(services, principal, wiring),
          sessions: pgSessionStore({ services, owner, newId: randomUUID }),
          meter: wiring.meter,
          clock: clockOf(services),
          git: null,
          root: session,
          limit: CREW_LIMIT,
          // The project's Frontier-call cap, read at each reply (raise it and a stopped worker goes on).
          frontierCap: await frontierCapOf(services, principal, root.projectId),
          askPerson: labelledAsk(
            workerAsker(services, request.runKey, session.id, (action, escalation, signal) =>
              request.ask === null ? Promise.resolve('deny') : request.ask(action, escalation, signal),
            ),
          ),
          explainModel: (spec) => explainSubagentModel(spec),
          ladder,
          // The Claude Code parent's calls go through its account, never this crew's meter: its model prices the
          // worker-spend estimate's parent-alone figure.
          ...(request.parentModel === undefined ? {} : { parentModelId: request.parentModel }),
        }),
      );
    }
    // The project's plans and invariants (A2.24, A2.28), as a turn of the agent has them: a lent action is held to the
    // session's open plan (nothing runs before it is approved) and an edit to the accepted invariants.
    const harness = projectless ? null : harnessFilesFor(services, principal, root.projectId);
    const built = buildRuntime(services, principal, projectless ? null : host, {
      lanes,
      crew,
      tests,
      harness,
      reviewer: false,
      projectless,
      working,
    });
    // Round two: a tool of a quality switch that is off is not lent either (the off arm's tool list is the one before).
    const switches = await projectSwitches(services, principal, root.projectId, session.id);
    const offered = switchedOn(
      offeredToSession([...built.runtime.offeredTools(), ...(built.options.sessionTools?.(session.id) ?? [])], session),
      switches,
    );
    const lent = lendTools(
      {
        ports: built.ports,
        session,
        turnId: request.runKey,
        task: request.task,
        offered,
        emit: request.emit,
        ask: request.ask,
        engineJudges: request.engineJudges,
        harness: built.runtime.harness,
        rules: built.runtime.rules,
      },
      lendable(offered, request.taken),
    );
    // The reply's run hears what arrives for the session between its steps, as a turn of the agent does (its
    // boundary: the lanes' inbox, the room, a deploy's outcome), through Claude Code's hooks.
    const boundary = request.reply && lanes !== null ? built.options.boundary : undefined;
    return {
      tools: lent.tools,
      prompt: lentToolsPrompt(
        lent.tools.map((tool) => tool.name),
        request.toolPrefix,
      ),
      delivery:
        boundary === undefined
          ? null
          : async (after, edited, subagent) => {
              // A file this step wrote that another chat wrote lately: told in this same delivery (./folder-edits.ts).
              // (A projectless chat's folder is its own: no other chat writes there.)
              if (!projectless)
                noteFolderEdits(
                  services,
                  session.projectId,
                  { id: session.id, title: session.title, modelId: runModel() },
                  edited,
                );
              // A step of one of Claude Code's own subagents: what waits for the session (a peer's message, a room
              // post) is taken only at a hook of the run's main thread, whose model is the chat's.
              if (subagent === true) return null;
              const texts = await boundary(session, AbortSignal.timeout(DELIVERY_TIMEOUT_MS), after);
              const kept = texts.filter((text) => text.trim() !== '');
              return kept.length === 0 ? null : kept.join('\n\n');
            },
      async close() {
        lent.uninstall();
        // The run ended, its workers did not: they go on under the session (./crew.ts) on this run's host and project
        // files, which close once the last of them has ended (at once when none runs).
        const workersEnded = request.reply ? crews.detach(session.id) : Promise.resolve();
        tests?.close();
        const closing = workersEnded.then(async () => {
          await host.close().catch((error: unknown) => {
            services.log.warn(
              { err: error, sessionId: session.id },
              'sessions: a Claude Code run’s tool host did not close',
            );
          });
          await harness?.close().catch((error: unknown) => {
            services.log.warn(
              { err: error, sessionId: session.id },
              'sessions: a Claude Code run’s project files did not close',
            );
          });
        });
        if (!request.reply) await closing;
      },
    };
  };
  return self;
}

/**
 * The session `sessionId` for `principal`, or `not_found`: every route that reads or writes a session goes through
 * here, and through ./session-access.ts (accounts phase 3b): its project must be one they may open, or the session
 * their own projectless chat. Anyone else's session is not found, whatever its id.
 */
export async function sessionFor(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<AgentSession> {
  const session = await pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID }).getSession(
    sessionId,
  );
  if (session === null || !(await maySeeSessionsOf(services, principal, session.projectId))) {
    throw notFound('The session');
  }
  return session;
}

export async function startSession(
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: {
    readonly title?: string;
    readonly mode: Mode;
    /** The workflow starting it (A2b.16): its check-budget level then governs the session's tasks. */
    readonly workflowId?: string | null;
  },
): Promise<AgentSession> {
  const ceiling = ceilingOf(principal);
  if (!withinCeiling(request.mode, ceiling)) throw forbidden(refusal(request.mode, ceiling));
  const session = await runtimeFor(services, principal, null).createSession({
    projectId,
    title: request.title ?? UNTITLED_SESSION,
    mode: request.mode,
    ceiling,
  });
  const workflowId = request.workflowId ?? null;
  if (workflowId !== null) await recordSessionWorkflow(services, ownerOf(principal), session.id, workflowId);
  return session;
}

/**
 * Closes the session (A1.23): it takes no more replies, and its own scratch folder is removed (nothing of any other
 * session's). Refused while it is answering.
 */
export async function closeSession(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<AgentSession> {
  const session = await sessionFor(services, principal, sessionId);
  if (session.status === 'closed') return session;
  if (sessionAnswering(services, sessionId)) throw validation('This session is answering: stop it first.');
  const closed = await pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID }).updateSession(
    sessionId,
    { status: 'closed' },
  );
  // Its workers still running in the background stop with it (./crew.ts).
  crewsOf(services).stopSession(sessionId);
  // A closed session leaves every shared copy it was on (backlog shared-file-stale-slots-wedge).
  if (moduleRuns(services, 'co-editing')) await coEditingOf(services).service.leaveEverywhere(sessionId);
  // (A projectless chat has no project folder to close; its own Claude Code folder goes below.)
  if (!(await isChatsContainer(services, session.projectId)))
    await hostingOf(services).sessionClosed?.(principal, session.projectId, sessionId);
  // A projectless chat's own Claude Code folder (nothing for any other session: the path is per session).
  await removeChatFolders(services, [sessionId]);
  return closed;
}

export async function switchMode(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  mode: Mode,
): Promise<AgentSession> {
  const session = await sessionFor(services, principal, sessionId);
  const ceiling = await sessionCeiling(services, principal, session);
  let updated: AgentSession;
  try {
    updated = await runtimeFor(services, principal, null).setMode(sessionId, mode, ceiling);
  } catch (error) {
    if (error instanceof ModeRefused) throw forbidden(refusal(mode, ceiling));
    throw error;
  }
  // A Claude Code reply running now switches at once, not at the next reply (./claude-live-mode.ts).
  await liveModeSwitched(services, sessionId, session.mode, updated.mode);
  return updated;
}

/**
 * Where a reply's live events go, and how the person answers its cards. `clientAsks`: a client-hosted session, whose
 * own tool host asks its user in the session's mode (./client-host.ts), so the call goes to the client instead of a
 * second prompt here. `filing`: local mode files each prompt as an approval too (./local-approvals.ts); the first
 * answer, the card's or the approval's, decides it.
 */
function ioFor(
  services: AppServices,
  runKey: string,
  sessionId: string,
  cards: Part[],
  clientAsks = false,
  filing: PromptFiling | null = null,
) {
  const live = liveTurnsOf(services);
  return {
    emit(event: RuntimeEvent) {
      if (event.type === 'part') {
        const at = cards.findIndex((card) => card.id === event.part.id);
        if (at >= 0) cards[at] = event.part;
        else cards.push(event.part);
      }
      live.emit(runKey, event);
    },
    askPerson(
      request: Parameters<Parameters<AgentRuntime['runTurn']>[2]['askPerson']>[0],
      escalation: string | null,
      signal: AbortSignal,
    ): Promise<PermissionDecision> {
      if (clientAsks) return Promise.resolve('allow_once');
      // The verifier's mutant (verify-local-agent-loop): a prompt nobody answers lets the call through.
      if (promptBypassed()) return Promise.resolve('allow_once');
      const requestId = randomUUID();
      const part: PermissionRequestPart = {
        type: 'permission_request',
        id: requestId,
        action:
          request.effect === 'execute' || request.effect === 'control'
            ? 'execute'
            : request.effect === 'vcs'
              ? 'vcs'
              : 'edit',
        tool: request.tool,
        target: request.target,
        cwd: null,
        sessionRule: request.sessionRule ?? '',
        options: ['allow_once', 'allow_session', 'deny'],
        status: 'pending',
        decision: null,
        ...(escalation === null ? {} : { reason: escalation }),
      };
      return waitForPerson(services, runKey, sessionId, part, filing, signal);
    },
  };
}

/** A reply's way to ask its person (`ioFor` › askPerson, a Claude Code run's `ask`). */
type AskFn = ReturnType<typeof ioFor>['askPerson'];

/**
 * Where a worker's question goes (backlog killed-background-work): to the reply that started it while that runs. A
 * worker goes on after its reply ended (./crew.ts): its question then goes to the session's running reply when one
 * runs, else to the approvals where prompts are filed as approvals too (local mode); else it is denied, said so by the
 * gate, since nobody is there to answer it.
 */
function workerAsker(services: AppServices, runKey: string, sessionId: string, own: AskFn): AskFn {
  return (request, escalation, signal) => {
    const running = liveTurnsOf(services).running(sessionId);
    if (running === runKey) return own(request, escalation, signal);
    if (running !== null) return ioFor(services, running, sessionId, []).askPerson(request, escalation, signal);
    return promptsFileApprovals(services) ? own(request, escalation, signal) : Promise.resolve('deny');
  };
}

/**
 * Starts a reply (or finds the one already running under `runKey`), and returns its events as the contract's
 * stream: re-sending the same reply id re-attaches instead of starting a second turn. `resumeAfter`: how many of the
 * reply's events (not counting `message.created`) the client already holds; only the later ones are sent. The events
 * are the same on every re-attach (they are rebuilt from the same saved offsets), so a count is an offset.
 * `opening`: parts the new turn carries from its start, before the model answers (the pick on a Choices page,
 * A2c.6): saved with the turn like its cards, ignored when the reply re-attaches. `liveActivity`: the client reads
 * `message.activity`; for any other the events are left out before `resumeAfter` counts, so its offsets hold.
 * `snapshot` (a page re-attaching, never with `resumeAfter`): the reply as it stands comes in one `message.created`,
 * then only the events after it (./reply-snapshot.ts).
 */
export async function* reply(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  runKey: string,
  content: string,
  signal: AbortSignal,
  resumeAfter = 0,
  choice: TurnExtras['choice'] = {},
  opening: readonly Part[] = [],
  chat: ChatTurnWiring | null = null,
  /** The client reads `message.activity` (`SendCodeMessageRequest.liveActivity`); otherwise none is sent or counted. */
  liveActivity = false,
  /** `SendCodeMessageRequest.snapshot`: ignored with `resumeAfter`, whose count is of the events one by one. */
  snapshot = false,
  /** The files attached to a session's message (`SendCodeMessageRequest.attachmentIds`, ./send-attachments.ts). */
  attachments?: ChatTurnWiring['attachments'],
): AsyncGenerator<StreamEvent> {
  let skip = resumeAfter;
  // The reply late messages start (./steers.ts): its words are theirs, whoever asks for it (the server or the page).
  const carried = steersOf(services).carried(runKey);
  for await (const event of replyEvents(
    services,
    principal,
    sessionId,
    runKey,
    carried?.sessionId === sessionId ? carried.input : content,
    signal,
    choice,
    opening,
    chat,
    snapshot && resumeAfter === 0,
    chat?.attachments ?? attachments,
  )) {
    // An older client's parser refuses an event type it does not know: activity goes only to one that asked.
    if (event.type === 'message.activity' && !liveActivity) continue;
    // `message.created` always goes out (the page needs the head); every other event counts toward `resumeAfter`.
    if (event.type === 'message.created') yield event;
    else if (skip > 0) skip -= 1;
    else yield event;
  }
}

/**
 * How a reply's turn begins: a new one, or (local mode, after a crash or a drain) one the in-process engine resumes
 * from its journal (`open`) or runs again from its input because it never journalled a start (`fresh`: nothing ran).
 */
export type TurnStart = 'new' | 'open' | 'fresh';

/**
 * The crew's runtime with each subagent's start handled before it runs: its work planned as a task (A2b.16: the plan
 * kept under the root session with the subagent's id, shown on its crew card, read by the decorated reviewer and
 * ladder review), and its share of the reply's split work handed to the supervisor's split step (A4g.9: parts of one
 * feature on one file share its live copy).
 */
function startedSubagents(
  runtime: AgentRuntime,
  checks: SessionChecks | null,
  coEdit: SessionCoEdit | null,
  store: ReturnType<typeof pgSessionStore>,
  onPlanned: (subagentId: string, plan: CheckPlan) => void,
): AgentRuntime {
  if (checks === null && coEdit === null) return runtime;
  return {
    ...runtime,
    async runTurn(sessionId, input, io, signal) {
      const subagent = await store.getSession(sessionId);
      if (subagent !== null) {
        const plan = await checks?.planTask({ taskId: sessionId, subagentId: sessionId, input, mode: subagent.mode });
        if (plan !== undefined && plan !== null) onPlanned(sessionId, plan);
        if (subagent.subagent !== null)
          await coEdit?.split({ agentId: sessionId, role: subagent.subagent.role, task: subagent.subagent.task });
      }
      if ((subagent?.subagent ?? null) === null || coEdit === null)
        return runtime.runTurn(sessionId, input, io, signal);
      try {
        return await runtime.runTurn(sessionId, input, io, signal);
      } finally {
        // Its round ended (done, failed or stopped): it holds no slot on any shared copy (backlog
        // shared-file-stale-slots-wedge; a follow-up opens the file again).
        await coEdit.ended(sessionId);
      }
    },
  };
}

/**
 * Starts a reply's turn in this process (the path before the engine channel, and when no engine is here). In local
 * mode it runs in the in-process engine (../engine/local.ts): the reply is recorded before it starts, every step is
 * journalled, a drain pauses it (the run stays open for the next launch) and only an end forgets it. `start` other
 * than `new`: the next launch continuing a recorded reply (./local-resume.ts), whose saved events it continues.
 */
/**
 * D.7: while an update of this app is between its restart and its health gate, no new turn runs on it (409). The
 * send route asks before it opens its stream, so the page gets the refusal as the answer, not inside a reply.
 */
export function refuseWhileUpdating(services: AppServices): void {
  if (moduleRuns(services, 'deploys') && deploysOf(services).sessionsHeld() && !deploySessionSeams.heldTurnsAccepted)
    throw conflict(
      'This app is updating: your sessions continue once the new version is healthy. Send this again then.',
    );
}

/** How long a new message waits for a stopped turn of its session to end before it is refused. */
const STOPPING_TURN_WAIT_MS = 20_000;

export async function startInHub(
  services: AppServices,
  principal: Principal,
  asked: Awaited<ReturnType<typeof sessionFor>>,
  runKey: string,
  content: string,
  choice: TurnExtras['choice'],
  opening: readonly Part[],
  clientHosted: boolean,
  start: TurnStart = 'new',
  chat: ChatTurnWiring | null = null,
  /** A line the reply starts with before the agent answers (the project's Claude account ran out: ./on-claude-code.ts). */
  notice: string | null = null,
): Promise<void> {
  const live = liveTurnsOf(services);
  const owner = ownerOf(principal);
  // A chat with no project that works in a project (./working-project.ts) is that project's for this turn: its folder,
  // tools and instructions; one that works in none has no folder (./projectless-runtime.ts).
  const place = await turnPlaceOf(services, principal, asked);
  const { session, projectless, working } = place;
  const sessionId = session.id;
  const engine: LocalEngine | null = clientHosted ? null : localEngineOf(services);
  if (start === 'new') refuseWhileUpdating(services);
  // A tripped spend tripwire refuses a new turn of this app's agent on a model that bills (Claude Code, OpenCode and
  // Codex turns never come here). Each turn is recorded once open: a trip stops the billed ones
  // (../spend-tripwire/hold.ts).
  if (start === 'new') await refuseTurnWhileTripped(services, owner.orgId, choice.modelId);
  if (engine !== null && start === 'new') {
    const recorded = engine.begin({
      sessionId,
      runKey,
      input: content,
      choice: choice.modelId === undefined && choice.effort === undefined ? null : choice,
    });
    if (!recorded) throw validation('The app is shutting down: send this again once it is back.');
  }
  const controller =
    start === 'new' ? live.open(runKey, sessionId, owner) : await live.reopen(runKey, sessionId, owner);
  trackHarnessTurn(services, runKey, { sessionId, orgId: owner.orgId, modelId: choice.modelId });
  const hosting = hostingOf(services);
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  // A3.14: the worker lease the session is placed on, else the project's own sandbox host.
  // The model the turn is routed to (set below, before the turn runs), kept with each file it writes
  // (./folder-edits.ts › writerOf).
  let turnModel: string | null = null;
  const lazy = lazyToolHost(
    () => turnHost(services, hosting, principal, session.projectId, sessionId, () => turnModel),
    sessionId,
  );
  // A client-hosted session's tools run on the person's machine: no server host, checkpoint or hunk review here.
  const modeNow = async () => (await store.getSession(sessionId))?.mode ?? 'plan';
  // A5.10: tests-first mode decides each edit before the host sees it, and checks the work when the turn ends.
  const testsFirst = testsFirstWiring(services, principal, sessionId);
  const host = projectless
    ? null
    : testsFirst.host(
        clientHosted
          ? { ...clientToolHost(live, runKey, sessionId, modeNow), checkpoints: null, close: () => Promise.resolve() }
          : reviewingToolHost(
              snapshotting(lazy, lazy.checkpoints, sessionId),
              editReview(services, runKey, sessionId, modeNow),
            ),
      );
  // The project's own pieces are none of a projectless chat's (each reads the project's folder or settings).
  const projectWork = !clientHosted && !projectless;
  // The reply's crew (A2.6, A2.7): its subagents run on a second runtime over a shared view of the same tool host
  // (./crew.ts), metered per ledger context; the bar reads it through `listCodeSubagents` and `code.crew`.
  const crews = crewsOf(services);
  // A2b.16: this reply is a task whose checks are planned before its work (the crew card shows why); A4g.9: the
  // session's co-edit folder over the app's shared copies.
  const workflowId = projectWork ? await sessionWorkflowOf(services, owner, sessionId) : null;
  const checks = projectWork ? sessionChecks(services, principal, session, runKey, workflowId) : null;
  const coEdit = projectWork ? await sessionCoEdit(services, principal, session) : null;
  if (start === 'new')
    await checks?.planTask({
      taskId: runKey,
      subagentId: null,
      input: content,
      mode: session.mode,
    });
  // The routing ladder (A2.39): the organisation's list and the session's mode, read once per reply. Its no-tests
  // reviews are on the check budget.
  const ladderModel = hosting.model(principal);
  const ladder = await ladderRoutingFor(
    services,
    principal,
    session,
    checks === null ? ladderModel : checks.ladderModel(ladderModel),
    { apiGate: callsThroughAccounts(services) },
  );
  const wiring: CrewWiring = {
    meter: createSpendMeter(),
    // Parent by request (./worker-models.ts): the agent may name a worker's model ("have qwen do it"), send it
    // follow-ups and escalate its task; no switch, offered wherever there is a catalogue to name from.
    tools: subagentToolSet(
      (id, subagentId) => crews.crewOf(id, subagentId),
      ladderMenu(ladder),
      workerToolsFor(services, principal, session.projectId, content),
      // Claude Code subagents, by the parent's choice, where the project has a Claude account (./crew-on-claude-code.ts).
      projectWork ? await claudeSubagentsFor(services, owner, session.projectId, false, session.id) : null,
      personWroteFor(services),
    ),
  };
  // A projectless chat joins the directory as any chat does (it finds, messages and is messaged by the person's other
  // chats, and reads what waits for it at each step); it has no lanes or project room (../lanes/session-tools.ts).
  const lanes = await laneSessionWiring(services, principal, session, { projectless });
  const tests = sessionTestsWiring(
    services,
    sessionId,
    projectless ? null : (hosting.tests?.(principal, session) ?? null),
  );
  // A2b.8: the supervisor's "stronger model" step applies to the next turn, unless the person picked a model.
  const supervisorStronger =
    choice.modelId === undefined || choice.modelId === AUTO_MODEL_ID
      ? ((await hosting.supervisorModel?.(sessionId)) ?? null)
      : null;
  // Main-turn Auto (./main-route.ts): `auto`, or no pick with the session's routing on, runs on the entry the Fast
  // router picks from the message (a failed last reply climbs one entry instead); a person's pick always wins.
  const routed = await routeMainTurn(services, {
    session,
    content,
    choice,
    config: ladder.config,
    // A hosting that does not route (a proof's scripted one) runs as with routing off; an assistant chat's turn keeps
    // its own model picker (the chat composer), so only a code session's reply is routed.
    routes: hosting.routeMainTurn === true && chat === null,
    model: ladderModel,
    supervisorModel: supervisorStronger,
    signal: controller.signal,
  });
  const override = routed.assignment === null ? supervisorStronger : null;
  // Instructions come from the checkout the tools act on: the person's machine, a worker lease or an SSH machine
  // read through the turn's own host; the hub's sandbox host keeps reading the project's folder here.
  const elsewhere =
    clientHosted ||
    onWorkerLease(services, principal, sessionId) ||
    (await machineRunsOnOf(services, owner, sessionId)) !== null;
  const extras = {
    projectId: session.projectId,
    choice: override === null ? routed.choice : { ...routed.choice, modelId: override },
    instructionHost: elsewhere ? host : null,
  };
  turnModel =
    extras.choice.modelId === undefined || extras.choice.modelId === AUTO_MODEL_ID ? null : extras.choice.modelId;
  // The project's plans and knowledge (A2.24–A2.28) live in its folder on the hub: a client-hosted session has none.
  const harness = projectWork ? harnessFilesFor(services, principal, session.projectId) : null;
  // A2b.16: with a definition of done, the turn's verifier is the project's, its definition on the check budget.
  const verifier = projectWork ? await sessionVerifier(services, principal, session, runKey, checks, harness) : null;
  const journal = engine?.journalFor(sessionId) ?? null;
  const runtime = runtimeFor(services, principal, host, {
    lanes,
    crew: wiring,
    extras,
    harness,
    tests,
    journal,
    checks,
    coEdit,
    verifier,
    chat,
    projectless,
    working,
    context: chat === null ? await sessionTurnContext(services, principal, sessionId, content) : null,
  });
  const cards: Part[] = [];
  const filing = { principal, session: { id: sessionId, title: session.title } };
  const replyIo = ioFor(services, runKey, sessionId, cards, clientHosted, filing);
  const io: typeof replyIo = {
    ...replyIo,
    emit(event) {
      // Stopped (the person's Stop): its workers stop with it and never report back (./crew.ts › stopForPerson).
      if (event.type === 'turn.ended' && event.turn.status === 'stopped') {
        crews.stopForPerson(sessionId);
        // A stopped session leaves every shared copy it was on (backlog shared-file-stale-slots-wedge).
        void coEdit?.ended(sessionId).catch(() => undefined);
      }
      // The reply says, as it ends, what its end does to the workers still running (./crew.ts › endingNote).
      const note = event.type === 'turn.ended' ? crews.endingNote(sessionId) : null;
      if (note !== null) replyIo.emit({ type: 'text.delta', turnId: runKey, text: `\n\n${note}\n` });
      replyIo.emit(event);
    },
  };
  // A worker's runtime on the server's tools: as Claude Code when its parent asked, else this app's agent.
  const serverMember = (memberHost: ToolHostPort | null) =>
    crewOnClaudeCode(
      services,
      principal,
      session,
      runKey,
      runtimeFor(services, principal, memberHost, { crew: wiring, ladder, checks, coEdit }),
      // Each member's Claude Code run is lent this app's agent tools like a session's own run.
      { runTools: engineRunToolsFor(services, principal) },
    );
  const memberRuntime = (runtime: AgentRuntime) =>
    startedSubagents(runtime, checks, coEdit, store, (subagentId, plan) => {
      crews.setChecks(sessionId, subagentId, subagentChecksOf(plan));
    });
  crews.attach(
    session,
    owner,
    createCrew({
      runtime: memberRuntime(
        // A2.6 on a Claude account: a subagent its parent started with `claudeCode` runs as Claude Code on the
        // project's account (./crew-on-claude-code.ts); a client-hosted session's tools are on the person's machine.
        host === null
          ? runtimeFor(services, principal, null, { crew: wiring, ladder, projectless })
          : clientHosted
            ? runtimeFor(services, principal, sharedToolHost(host), { crew: wiring, ladder, checks, coEdit })
            : serverMember(sharedToolHost(host)),
      ),
      // A worker started with a lane gets its own (./worker-lanes.ts): its tools work in its worktree.
      lanes:
        host === null || clientHosted || projectless
          ? null
          : workerLanes(services, principal, {
              mode: ceilingOf(principal).max,
              runtimeOn: (laneHost) => memberRuntime(serverMember(laneHost)),
              modelOf: () => turnModel,
            }),
      projects: projectless ? null : otherProjects(services, principal, wiring),
      sessions: store,
      meter: wiring.meter,
      clock: clockOf(services),
      git: null,
      root: session,
      limit: CREW_LIMIT,
      frontierCap: await frontierCapOf(services, principal, session.projectId),
      askPerson: labelledAsk(
        workerAsker(services, runKey, sessionId, (request, escalation, signal) =>
          io.askPerson(request, escalation, signal),
        ),
      ),
      explainModel: (spec) => explainSubagentModel(spec),
      ladder,
    }),
  );
  if (start === 'new') for (const part of opening) io.emit({ type: 'part', turnId: runKey, part });
  // The entry Auto placed the reply on, and why, first in the reply (shown like a crew card's model line).
  if (start === 'new' && routed.part !== null) io.emit({ type: 'part', turnId: runKey, part: routed.part });
  if (start === 'new' && notice !== null)
    live.emit(runKey, { type: 'text.delta', turnId: runKey, text: `${notice}\n\n` });
  // A turn on a limited model of the person's own server holds a place for the whole turn, or waits in line with the
  // reply saying the model is busy (./local-slots.ts: two sessions on one slot would evict each other's cache).
  const localSlot = localSlotsOf(services).queueFor(extras.choice.modelId);
  const placed =
    localSlot === null
      ? Promise.resolve()
      : waitForLocalSlot(localSlot, runKey, controller.signal, () => {
          io.emit({
            type: 'activity',
            turnId: runKey,
            activity: { kind: 'model', at: services.now().getTime(), note: 'model-busy' },
          });
        });
  // A resumed turn continues from its journal; one that never journalled a start runs again from its input.
  const work: Promise<Turn | null> = placed.then(() =>
    start === 'open'
      ? runtime.resumeOpenTurns(() => io, controller.signal).then((turns) => turns[0] ?? null)
      : runtime.runTurn(sessionId, content, io, controller.signal),
  );
  if (engine !== null) engine.track(runtime, work);
  void work
    .then((turn) => {
      // A2.2: a drained turn stays `running` and its run stays open (the next launch resumes it); any other end
      // forgets the run.
      if (turn?.status !== 'running') engine?.end(sessionId, runKey);
      if (routed.assignment !== null && turn?.status !== 'running') mainTurnEnded(services, sessionId, turn);
      if (turn === null) return;
      if (turn.status === 'failed') hosting.supervise?.(sessionId);
      testsFirst.ended(turn);
      // A2b.2: a finished turn leaves the project's handoff for the next session (after the reply has ended).
      if (projectless) return;
      void Promise.resolve(hosting.turnEnded?.(principal, session, turn)).catch((error: unknown) => {
        services.log.warn({ err: error, sessionId }, 'sessions: the turn end could not be recorded');
      });
    })
    .catch((error: unknown) => {
      engine?.end(sessionId, runKey);
      if (routed.assignment !== null) mainTurnEnded(services, sessionId, null, true);
      services.log.warn({ err: error, sessionId }, 'sessions: a turn failed to run');
      hosting.supervise?.(sessionId);
    })
    .finally(() => {
      localSlot?.release(runKey);
      // The reply ended, its workers did not: they go on under the session (./crew.ts), on this reply's host and
      // project files, which close once the last of them has ended.
      const workersEnded = crews.detach(sessionId);
      tests.close();
      // What waited for this turn to end runs now (./mid-turn.ts: settings changed mid-turn, a late message's reply).
      live.release(runKey, sessionId);
      // A lane waiting on the project folder may merge now (../lanes/merge-back.ts).
      if (!projectless && moduleRuns(services, 'lanes')) mergeBackOf(services).turnEnded(session.projectId, sessionId);
      // A host that never opened (no sandbox runner here, say) rejects its close: logged, never an unhandled rejection
      // that takes the whole server down.
      const closeFailed = (error: unknown): void => {
        services.log.warn({ err: error, sessionId }, 'sessions: a turn host could not be closed');
      };
      void workersEnded.then(() => {
        host?.close().catch(closeFailed);
        harness?.close().catch(closeFailed);
      });
    });
}

/**
 * A reply's events: the turn runs in this process (the in-process engine, ../engine/local.ts, or `startInHub` for a
 * client-hosted session or one with no engine), and a reply re-attached after a restart picks up the saved events
 * where they end. The engine as a service of its own (engine/service, engine/hub) is archived with the old hosted build (L.11).
 */
async function* replyEvents(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  runKey: string,
  content: string,
  signal: AbortSignal,
  sent: TurnExtras['choice'],
  opening: readonly Part[],
  chat: ChatTurnWiring | null,
  /** Re-attaching: the reply as it stands in one head, then only later events (`SendCodeMessageRequest.snapshot`). */
  snapshot: boolean,
  /** The files the person attached (a chat's, or a session message's): see `ChatTurnWiring.attachments`. */
  attached: ChatTurnWiring['attachments'],
): AsyncGenerator<StreamEvent> {
  const live = liveTurnsOf(services);
  const owner = ownerOf(principal);
  const session = await sessionFor(services, principal, sessionId);
  // The model the message names, else the one the person saved on the session (./choice.ts), else routing/defaults.
  const choice = savedChoiceOver(sent, await asOwner(services, owner, (db) => sessionChoiceOf(db, sessionId)));
  // A1.23: a closed session takes no more replies (its scratch is gone).
  if (session.status === 'closed') throw validation('This session is closed.');
  let already = live.running(sessionId);
  // A turn the person stopped (or whose main reply they stopped, its background agents working on), or one ending
  // now: the new message ends it and goes after it, never refused (2026-12-13: a follow-up sent right after
  // Stop met and was lost).
  if (already !== null && already !== runKey && live.stopping(already)) {
    await live.endBefore(already, STOPPING_TURN_WAIT_MS);
    already = live.running(sessionId);
  }
  if (already !== null && already !== runKey) throw validation('This session is already answering.');
  // Two requests may both find a reply not started (the reply a late message starts is started by the server, and the
  // page that sent the message may ask for it too, ./mid-turn.ts): one claims and starts it, the other waits and follows.
  const fresh = already === null && !(await live.hasEvents(owner, runKey));
  const claimed = fresh && live.claimStart(runKey);
  if (fresh && !claimed) await live.whenStarted(runKey);
  if (claimed) {
    try {
      // A session in a lane runs at most at the lane's mode: a mode above it is refused, never silently lowered.
      const ceiling = await sessionCeiling(services, principal, session);
      if (!withinCeiling(session.mode, ceiling)) throw forbidden(refusal(session.mode, ceiling));
      // A projectless chat (./projectless-runtime.ts) runs here on this app's agent, or on Claude Code when the person
      // switched it on (in the chat's own empty folder, ./engine-files.ts › `chatFolderOf`): a peer's engine and an SSH
      // placement each work in a project folder, and it has none.
      const projectless = await isChatsContainer(services, session.projectId);
      const clientHosted = !projectless && (await toolHostKindOf(services, owner, sessionId)) === 'client';
      // L.23: a session moved to a paired peer's engine runs its turn there; its events come back into this reply.
      const peer = clientHosted || projectless ? null : await runsOnOf(services, owner, sessionId);
      const onMachine = !projectless && (await machineRunsOnOf(services, owner, sessionId)) !== null;
      // A project (or the person's default) with a Claude account runs its turns on Claude Code as that account, its
      // tools here (not on an SSH machine): ./on-claude-code.ts. A revoked account is refused, never moved to the API.
      const claude =
        clientHosted || peer !== null || onMachine
          ? null
          : await claudeEngineOf(services, owner, session.projectId, sessionId);
      if (claude?.kind === 'refused') throw conflict(claude.message);
      // A chat on a registered harness (OpenCode, Codex: ./on-harness.ts) runs its turn there, as its account for the
      // chat's model; one that cannot run now is refused saying why, never moved to another harness or the API.
      const harnessId =
        clientHosted || peer !== null || onMachine ? null : await sessionHarnessOf(services, owner, sessionId);
      const onHarness =
        harnessId === null
          ? null
          : await harnessTurnOf(
              services,
              principal,
              session,
              harnessId,
              choice.modelId === undefined || choice.modelId === AUTO_MODEL_ID ? null : choice.modelId,
            );
      if (onHarness !== null && 'refused' in onHarness) throw conflict(onHarness.refused);
      // Where this turn works, on whichever engine (./arrival.ts): a second session's first turn gets its own lane
      // when another is already working in the project, and it is told who else is here. A session placed elsewhere
      // (a peer's engine, a worker lease, an SSH machine, the person's machine) works where it is placed.
      const placed =
        projectless || clientHosted || peer !== null || onMachine || onWorkerLease(services, principal, sessionId);
      await arriveForTurn(services, principal, session, placed ? null : ceilingOf(principal).max);
      // Its account ran out and the project continues on the API (`whenOut: api`): this app's agent answers, saying so.
      // Never another Claude account.
      const waterfall =
        claude?.kind === 'claude-code' ? await claudeWaterfallOf(services, owner, session.projectId, claude) : null;
      // Main-turn Auto routes over this app's ladder: a peer's engine and Claude Code take no `auto` (their own default).
      // A turn on Claude Code takes a chat's sections, its memory switch and the attached files itself (./claude-turn.ts);
      // any other turn reads the files from the chat's folder (`agentInput`).
      const onClaude =
        peer === null &&
        claude?.kind === 'claude-code' &&
        waterfall === null &&
        (choice.modelId === AUTO_MODEL_ID || modelRunsOnClaude(choice.modelId))
          ? claude
          : null;
      // An outside engine runs its own program on this machine: an admin's only (accounts phase 5, ./outside-engines.ts).
      if (onClaude !== null || onHarness !== null) refuseOutsideEngine(principal);
      // What happened while the session was not looking (a hub card's outcome, ./turn-notes.ts) comes before the words.
      // Marked delivered only once the turn started (below): a turn that fails to start leaves them for the next one.
      const turnNotes = await turnNotesFor(services, sessionId, content);
      const noted = turnNotes.content;
      const notes = noted.slice(0, noted.length - content.length);
      // A turn on Claude Code or a harness takes the chat's settings, else the session's own (./turn-context.ts).
      const settings =
        onClaude !== null || onHarness !== null
          ? (chat ?? (await sessionTurnContext(services, principal, sessionId, content)))
          : null;
      const agentContent =
        onClaude !== null || onHarness !== null || attached === undefined
          ? noted
          : `${notes}${await attached.agentInput()}`;
      // Every call the reply goes on to make is tagged as this message's (./reply-ledger.ts: its info line).
      await inReplyLedger(
        services,
        owner,
        sessionId,
        runKey,
        choice,
        async () => {
          // A session open in its terminal has one writer, that terminal (./terminal): no turn starts here meanwhile
          // (a loop, a schedule, a message sent before the terminal opened all come here last).
          refuseTurnWhileInTerminal(services, sessionId);
          if (peer !== null)
            await startOnPeer(services, principal, session, runKey, agentContent, withoutAuto(choice), peer);
          else if (onHarness !== null) {
            const started = await onHarness.runtime.startTurn({
              services,
              principal,
              session,
              runKey,
              content: noted,
              choice: withoutAuto(choice),
              account: onHarness.account,
              runTools: engineRunToolsFor(services, principal),
              extras: {
                ...(settings === null ? {} : { memory: settings.memory, sections: settings.sections }),
                ...(attached === undefined ? {} : { files: attached.files }),
              },
            });
            // A harness that takes mid-turn messages (Codex) gets them as they come, as Claude Code does; one that
            // does not (OpenCode) leaves them queued, and the turn's end carries them to the next reply (./steers.ts).
            if (started.steer !== undefined) steersOf(services).attach(runKey, sessionId, started.steer);
          } else if (onClaude !== null)
            await startOnClaudeCode(
              services,
              principal,
              session,
              runKey,
              noted,
              withoutAuto(choice),
              onClaude,
              engineRunToolsFor(services, principal),
              {
                ...(settings === null ? {} : { memory: settings.memory, sections: settings.sections }),
                ...(attached === undefined ? {} : { files: attached.files }),
                // An approved Claude Code plan moves a session still in Plan to the mode Claude Code goes on in: the
                // one it had before Plan, else Ask (./claude-live-mode.ts). One switched meanwhile keeps its mode.
                onPlanApproved: async () => {
                  const now = (await sessionFor(services, principal, sessionId)).mode;
                  if (now !== 'plan') return;
                  await switchMode(services, principal, sessionId, sessionPlanExitMode(services, sessionId, now));
                },
              },
            );
          else
            await startInHub(
              services,
              principal,
              session,
              runKey,
              agentContent,
              choice,
              opening,
              clientHosted,
              'new',
              chat,
              waterfall === null ? null : waterfallNotice(waterfall.label, waterfall.until),
            );
          // The person's pick pins the reply (../accounts/picked-model.ts), except while the project's own `whenOut: api`
          // setting moves a Claude account's work to the API's chain: that setting is the person's choice to switch models.
        },
        { pin: waterfall === null },
      );
      await turnNotes.delivered();
      // The first message names an untitled session (every one read "New session", so Attention listed four
      // "New session finished" nobody could tell apart; overnight 2026-11-19).
      const title = sessionTitleFrom(content);
      if (session.title === UNTITLED_SESSION && title !== '')
        await pgSessionStore({ services, owner, newId: randomUUID }).updateSession(session.id, { title });
      // The reply late messages start has started: nobody starts it again.
      steersOf(services).dropCarried(runKey);
    } finally {
      live.releaseStart(runKey);
    }
  }
  const turns = await pgSessionStore({ services, owner, newId: randomUUID }).listTurns(sessionId, { limit: 1000 });
  // The reply's place in the session: a new turn comes after the saved ones; a replayed one keeps its own, read
  // from its `turn.started` (the turn's id), so the head is held back until that event (the first or second one).
  const state: ReplyStreamState = {
    seq: 0,
    parts: [],
    position: turns.length * 2 + 2,
    messageId: runKey,
  };
  const head = (content = '', parts: readonly MessagePart[] = []): StreamEvent => ({
    type: 'message.created',
    message: {
      id: runKey,
      conversationId: sessionId,
      role: 'assistant',
      content,
      status: 'streaming',
      position: state.position,
      createdAt: services.now().toISOString(),
      parts,
    },
  });
  const held: StreamEvent[] = [];
  let started = false;
  // A page re-attaching asked for the reply as it stands (./reply-snapshot.ts): what the run recorded so far is folded
  // into the head, and only the events after it follow.
  let after = 0;
  if (snapshot) {
    const recorded = await live.snapshot(owner, runKey);
    const folded = foldRecorded(
      recorded.map((entry) => entry.event),
      state,
    );
    if (folded !== null) {
      const index = turns.findIndex((turn) => turn.id === folded.turnId);
      if (index >= 0) state.position = index * 2 + 2;
      started = true;
      after = recorded.at(-1)?.offset ?? 0;
      yield head(folded.content, folded.parts);
      yield* folded.after;
    }
  }
  for await (const entry of live.follow(owner, runKey, after, signal)) {
    if (!started && entry.event.type === 'turn.started') {
      const startedId = entry.event.turnId;
      const index = turns.findIndex((turn) => turn.id === startedId);
      if (index >= 0) state.position = index * 2 + 2;
      started = true;
      yield head();
      yield* held.splice(0);
    }
    for (const event of streamEventsOf(entry.event, state)) {
      // A client-hosted session's tool request before its turn started (its instruction files are read through the
      // person's machine while the turn is prepared, ./instructions.ts): held, the client never answered it and the
      // turn never started. The reply this request started is a new turn, its place after the saved ones: the head
      // goes out now. A follower keeps waiting for `turn.started` (the starter answers the tools).
      if (!started && claimed && event.type === 'tool.request') {
        started = true;
        yield head();
        yield* held.splice(0);
      }
      if (started) yield event;
      else held.push(event);
    }
  }
  if (!started) {
    yield head();
    yield* held;
  }
}

/**
 * Each turn's reply id (the run key its reply was opened under, `assistantClientMessageId`), from the turn's saved
 * `turn.started`: what a follower re-attaches with (the hub's session relay, P.4). A turn with no saved start has none.
 */
export async function replyIdsOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<ReadonlyMap<string, string>> {
  return firstRunsOf(await turnRunsOf(services, owner, sessionId));
}

/** Each turn's first run key: its reply id. */
export function firstRunsOf(runs: ReadonlyMap<string, readonly string[]>): ReadonlyMap<string, string> {
  const replies = new Map<string, string>();
  for (const [turnId, keys] of runs) if (keys[0] !== undefined) replies.set(turnId, keys[0]);
  return replies;
}

/**
 * Each turn's run keys, from the saved `turn.started` events (./run-starts.ts), in run key order (a turn resumed after
 * a restart has more than one). A turn with no saved start has none.
 */
export async function turnRunsOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const starts = await asOwner(services, owner, (db) => runStartsOf(db, sessionId));
  const runs = new Map<string, string[]>();
  for (const { runKey, turnId } of starts) runs.set(turnId, [...(runs.get(turnId) ?? []), runKey]);
  return runs;
}

export async function restoreCheckpoint(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  checkpointId: string,
): Promise<{
  readonly checkpoint: CheckpointPart;
  readonly restored: readonly string[];
  readonly deleted: readonly string[];
}> {
  const session = await sessionFor(services, principal, sessionId);
  if ((await toolHostKindOf(services, ownerOf(principal), sessionId)) === 'client')
    throw validation('This session runs on your machine: the hub keeps no checkpoint of its files.');
  const hosting = hostingOf(services);
  const host = lazyToolHost(() => hosting.toolHost(principal, session.projectId, sessionId), sessionId);
  // The person asked for this restore (it is their action, not the agent's): the host's own prompt is not needed.
  await host.setMode('acceptEdits');
  try {
    const known = (await host.checkpoints.list(sessionId)).find((ref) => ref.checkpointId === checkpointId);
    if (known === undefined) throw notFound('The checkpoint');
    const result = await restoreTo(host.checkpoints, sessionId, checkpointId);
    return {
      checkpoint: {
        type: 'checkpoint',
        id: checkpointId,
        checkpointId,
        label: known.label,
        files: known.files,
        createdAt: new Date(known.createdAt).toISOString(),
        restoredAt: services.now().toISOString(),
      },
      restored: result.restored,
      deleted: result.deleted,
    };
  } finally {
    await host.close();
  }
}

/** Stop: the reply ends at its next boundary. */
export function cancelReply(services: AppServices, _sessionId: string, runKey: string): void {
  liveTurnsOf(services).cancel(runKey);
}

/**
 * The person's Stop (`cancelCodeMessage`): as `cancelReply`, except that a Claude Code reply whose background agents
 * work stops only its answer the first time and leaves them working (./live.ts › stopByPerson).
 */
export function stopReplyByPerson(services: AppServices, _sessionId: string, runKey: string): void {
  liveTurnsOf(services).stopByPerson(runKey);
}

/** The reply id of the turn the session is answering here now (null: none): what Stop names (P.4, the link). */
export function answeringReply(services: AppServices, sessionId: string): string | null {
  return liveTurnsOf(services).running(sessionId);
}

/** Whether the session's turn here waits on the person (a card or an edit): its status is then `waiting`. */
export function waitsOnPerson(services: AppServices, sessionId: string): boolean {
  return liveTurnsOf(services).waitsOnPerson(sessionId);
}

/** Whether a turn of the session runs here (the orphaned-turn sweep leaves those alone). */
export function sessionAnswering(services: AppServices, sessionId: string): boolean {
  return liveTurnsOf(services).running(sessionId) !== null;
}

/** A client-hosted session's tool result (`submitCodeToolResult`): only for a call this session is waiting on. */
export async function submitToolResult(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  callId: string,
  result: unknown,
): Promise<null> {
  await sessionFor(services, principal, sessionId);
  if (!liveTurnsOf(services).submitTool(sessionId, callId, result)) throw notFound('The tool call');
  return null;
}
