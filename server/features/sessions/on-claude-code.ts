/**
 * A session's turns on Claude Code as the project's Claude account (2026-11-20).
 *
 * Which agent answers (`claudeEngineOf`): the ONE Claude account the strict resolver names for this person in this
 * project (its own assignment, else the person's app default: ../accounts/claude.ts `sessionEngineFor`), unless they
 * chose this app's agent for the project; this app's agent when there is no account at all. A revoked account is a
 * refusal said as such, and a turn that fails because the account is signed out or at its usage limit fails with that
 * said plainly: nothing ever moves a turn to the API pools by itself (docs/w0/A0.7, the ledger's strict rule).
 *
 * A turn (`startOnClaudeCode`): one run of the UNMODIFIED `claude` binary (`CLAUDE_CODE_BINARY`) through
 * ../engines/run.ts `startEngineRun`, under that account's own config folder and home, in the project's folder. Its
 * words, tool calls and results stream into this reply and are saved with the turn (./relayed-turn.ts); each of its
 * permission prompts is the same card the in-hub agent draws, answered under the session's mode (./person-answer.ts);
 * Stop stops the binary; the cost it reports goes on the ledger as REPORTED, under the account's label (Billed to
 * <account>; a subscription's figure is the equivalent cost, not billed). The engine's own session id is kept per
 * session AND account (`engine_claude_sessions`), so the next turn resumes it (`--resume`); another account starts
 * afresh, since Claude Code keeps its sessions in the account's own folder and never reads another's.
 *
 * This app's own tools reach the run as one more MCP server (../engines/tools-bridge.ts): a loopback server of the
 * run's own with a bearer token only that run's `--mcp-config` carries, closed when the turn ends, serving every tool
 * of the `/mcp` catalogue (./claude-tools.ts) and every tool this app's own agent has in this session but what Claude
 * Code does itself (./engine-run-tools.ts: the swarm, the machines and a leased worker's screen, the crew, fleet notes,
 * tests, previews, runs, lanes, deploys …, each through the session's gate), for THIS session's person, in its project
 * only.
 *
 * Each turn carries what a turn of this app's agent starts from (./claude-turn.ts): the notes recalled for the
 * message, on a fresh Claude Code session the project documents (the last handoff among them), and the attached
 * files (pictures as image blocks, files in a folder outside the checkout given with `--add-dir`); and it ends as one
 * ends (`hosting.turnEnded`: the project's handoff for the next session, the learner).
 *
 * Nothing here reads, stores or relays the account's sign-in: the binary signs in by itself in its own folder.
 */
import { randomUUID } from 'node:crypto';
import { engineEffort } from '@cuckcode/agent-runtime';
import { mkdir } from 'node:fs/promises';
import type { AgentSession, Turn } from '@cuckcode/agent-runtime';
import { CLAUDE_CODE_MODELS } from '../../../src/api/contract/index.ts';
import type { CodeEffort, CodeSessionEngine, PermissionRequestPart } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { claudeOutUntil, markClaudeOut, sessionEngineFor, sessionPrefsOf } from '../accounts/claude.ts';
import { chatEngineFor } from '../accounts/claude-chat.ts';
import { isChatsContainer } from './projectless-runtime.ts';
import { turnPlaceOf } from './working-project.ts';
import { chatFolderOf } from './engine-files.ts';
import { actorOf, sealingKey } from '../accounts/context.ts';
import type { AccountsEnv, Actor } from '../accounts/service.ts';
import { openForCode } from '../code/workspace.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { claudeCodeInstall } from '../engines/claude-install.ts';
import { usageLimitOf } from '../engines/claude-stream.ts';
import { actionOf, type RelaySink, type RelaySummary } from '../engines/relay.ts';
import { DEFAULT_BINARIES, startEngineRun } from '../engines/run.ts';
import { brand } from '../../../brand/brand.config.ts';
import type { ClaudeWhenOut } from '../../../src/api/contract/index.ts';
import { accountFolders, EngineRefused } from '../engines/sign-in.ts';
import { TOOLS_SERVER, ToolsBridge } from '../engines/tools-bridge.ts';
import { mergeBackOf } from '../lanes/merge-back.ts';
import { queueSessionLearning } from '../memory/learning/queue.ts';
import { claudeContextFor, withRunPrompt } from './claude-context.ts';
import { resumePlan, resumeRefused } from './claude-account-carry.ts';
import { keepConversationAt } from './claude-transcript-move.ts';
import { releaseStoppedAgents } from './claude-agents.ts';
import { arrivalNotesOf } from './arrival.ts';
import { sessionTreeDir } from '../acceptance/host.ts';
import { claudeHandoffFor, markSeenThrough, ultracodeOf } from './claude-handoff.ts';
import { conversationLeftBehind } from './claude-conversation-copies.ts';
import {
  bringForkedConversation,
  clearClaudeRewind,
  forkRefused,
  keepTurnPoint,
  pendingClaudeRewind,
  resumesAt,
} from './claude-rewind.ts';
import { claudeParentModelId, parentRequestFor, withParentRequest } from './claude-parent.ts';
import { sessionFocusOf } from './focus.ts';
import { memoryToolsForRun, type RunApprover } from './claude-tools.ts';
import type { EngineRunTools, EngineRunToolsFor, RunAsker } from './engine-run-tools.ts';
import { prepareEngineFiles, turnContextOf, turnMessage, type EngineTurnExtras } from './claude-turn.ts';
import { hostingOf } from './hosting.ts';
import { consumeClaudeTranscript, retireClaudeTranscript, transcriptFileOf } from './claude-transcripts.ts';
import { liveTurnsOf } from './live.ts';
import { waitForPerson, type PromptFiling } from './person-answer.ts';
import { autoReviewedDecide } from './claude-auto-review.ts';
import { safeCosts, transcriptOf } from './relayed-turn.ts';
import { landedSteersOf, steersOf } from './steers.ts';
import { attachLiveMode } from './claude-live-mode.ts';
import { asOwner, pgSessionStore, type SessionOwner } from './store.ts';
import { holdAccount, scheduleRecovery } from './recovery-store.ts';
import { recoverySettingsOf } from './recovery-settings.ts';
import { personTimeZone } from '../settings/module.ts';

/**
 * The model a message names, as Claude Code's `--model` takes it: one of its aliases (`CLAUDE_CODE_MODELS`) or a
 * Claude model id (`claude-…`, or this app's catalogue id `anthropic/claude-…` without its vendor); anything else
 * (another vendor's model picked before the session ran on Claude Code) runs Claude Code's own default instead of a
 * name it would refuse.
 */
export function claudeCodeModelOf(modelId: string | undefined): string | null {
  if (modelId === undefined) return null;
  if (CLAUDE_CODE_MODELS.some((model) => model.id === modelId)) return modelId;
  const bare = modelId.startsWith('anthropic/') ? modelId.slice('anthropic/'.length) : modelId;
  return /^claude-[\w.-]+(\[1m\])?$/.test(bare) ? bare : null;
}

/**
 * Whether a message's model lets the turn run on Claude Code: no model named, or a Claude one. A message that names
 * another vendor's model (local Qwen, Fireworks, OpenAI…) runs on this app's own agent whatever the project's Claude
 * account says, continuing from the saved transcript (the Claude Code session is kept for when a Claude model returns).
 */
export const modelRunsOnClaude = (modelId: string | undefined | null): boolean =>
  modelId === undefined || modelId === null || claudeCodeModelOf(modelId) !== null;

/** The `/mcp` tools that read or change a project itself: not lent to a projectless chat's run. */
const PROJECT_ONLY_MCP_TOOLS: ReadonlySet<string> = new Set([
  'get_project',
  'rename_project',
  'set_test_command',
  'read_project_document',
  'update_project_document',
  'list_worktrees',
  'create_worktree',
  'wipe_worktree',
]);

/** What a projectless chat's Claude Code run is told about its folder. */
const PROJECTLESS_RUN_NOTE =
  'This chat has no project: your working folder is an empty private folder that belongs to this chat alone. It is ' +
  'not a repository. Use it for scratch files only; if the work needs a real project, tell the person they can use ' +
  '"Move into a project…", which moves this chat and its history into one.';

/** What a session's turns run on: this app's agent, Claude Code as one account, or a refusal said as such. */
export type ClaudeSessionEngine = Awaited<ReturnType<typeof sessionEngineFor>>;

/** The modules a session on Claude Code needs (local mode runs both; an app without them keeps the agent). */
const NEEDS = ['accounts', 'engines'] as const;

const accountsEnv = (services: AppServices): AccountsEnv => ({
  db: services.db,
  key: sealingKey(services),
  now: services.now,
});

/** The actor the accounts read for a session's owner (only `userId` and `orgId` decide a Claude account). */
const actorOfOwner = (owner: SessionOwner): Actor | null =>
  owner.orgId === null ? null : { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: 'member' };

/** Who answers this person's turns in `projectId` (no account, or the modules missing: this app's agent). */
export async function claudeEngineOf(
  services: AppServices,
  owner: SessionOwner,
  projectId: string,
  sessionId: string,
): Promise<ClaudeSessionEngine> {
  const actor = actorOfOwner(owner);
  if (actor === null || !modulesRun(services, NEEDS)) return { kind: 'agent' };
  // Claude Code only for a session the person made one (2026-11-24): no project default, no routing.
  const row = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_sessions')
      .select(['claude_code', 'claude_account_id'])
      .where('id', '=', sessionId)
      .executeTakeFirst(),
  );
  if (row?.claude_code !== 1) return { kind: 'agent' };
  // As the chat's own pick when it made one (refused, naming it, when it may not), else the project's account.
  return chatEngineFor(accountsEnv(services), actor, projectId, row.claude_account_id);
}

/** The header's "Runs on" answer for a session whose turns run here (./runs-on.ts `runsOnView`). */
export async function sessionEngineView(
  services: AppServices,
  owner: SessionOwner,
  projectId: string,
  sessionId: string,
): Promise<CodeSessionEngine> {
  const engine = await claudeEngineOf(services, owner, projectId, sessionId);
  if (engine.kind === 'claude-code') {
    // Out, and the project continues on the API: the agent answers until the account resets, and the header says so.
    const waterfall = await claudeWaterfallOf(services, owner, projectId, engine);
    if (waterfall !== null)
      return {
        kind: 'agent',
        ranOut: { account: { id: waterfall.accountId, label: waterfall.label }, until: waterfall.until.toISOString() },
      };
    const reported = await reportedModelOf(services, owner, sessionId);
    return {
      kind: 'claude-code',
      account: { id: engine.accountId, label: engine.label },
      models: CLAUDE_CODE_MODELS,
      ...(reported === null ? {} : { reportedModel: reported }),
    };
  }
  if (engine.kind === 'refused') return { kind: 'refused', reason: engine.message };
  return { kind: 'agent' };
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type ResumeTables = {
  engine_claude_sessions: {
    session_id: string;
    account_id: string;
    engine_session_id: string;
    /** The model Claude Code said it ran on (engines 0005); null: it did not say. */
    model_id: string | null;
    updated_at: Date;
  };
};

/** The model Claude Code said it ran on in the session's newest run, or null. */
export async function reportedModelOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<string | null> {
  const row = await asOwner(services, owner, (db) =>
    db
      .$extendTables<ResumeTables>()
      .selectFrom('engine_claude_sessions')
      .select(['model_id'])
      .where('session_id', '=', sessionId)
      .where('model_id', 'is not', null)
      .orderBy('updated_at', 'desc')
      .executeTakeFirst(),
  );
  return row?.model_id ?? null;
}

export async function resumeIdOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  accountId: string,
): Promise<string | null> {
  const row = await asOwner(services, owner, (db) =>
    db
      .$extendTables<ResumeTables>()
      .selectFrom('engine_claude_sessions')
      .select('engine_session_id')
      .where('session_id', '=', sessionId)
      .where('account_id', '=', accountId)
      .executeTakeFirst(),
  );
  return row?.engine_session_id ?? null;
}

export interface ResumeRow {
  readonly accountId: string;
  readonly engineSessionId: string;
  readonly updatedAt: Date;
}

/** The session's resume ids, one per account, newest first (the conversation it ran last first). */
export async function resumeRowsOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<readonly ResumeRow[]> {
  const rows = await asOwner(services, owner, (db) =>
    db
      .$extendTables<ResumeTables>()
      .selectFrom('engine_claude_sessions')
      .select(['account_id', 'engine_session_id', 'updated_at'])
      .where('session_id', '=', sessionId)
      .orderBy('updated_at', 'desc')
      .execute(),
  );
  return rows.map((row) => ({
    accountId: row.account_id,
    engineSessionId: row.engine_session_id,
    updatedAt: new Date(row.updated_at),
  }));
}

/** What a turn says when it starts a fresh Claude Code conversation because the chat's could not come with it. */
export const freshConversationText = (label: string): string =>
  `This chat now runs as Claude account ${label}, and its Claude Code conversation could not be carried over from the account it ran on before, so Claude Code starts a fresh conversation here with a summary of the chat.`;

/** What the first turn after a rewind says when Claude Code could not continue its own conversation from that point. */
export const REWOUND_FRESH_TEXT =
  'This chat was rewound, and its Claude Code conversation could not be continued from that point, so Claude Code starts a fresh conversation here with a summary of the chat so far.';

/**
 * What a turn says when the conversation it would continue is not on this server any more (2026-12-15, Sample-app:
 * Claude Code had deleted it as unused; the turn failed with "the turn failed", and the Resend after it said the chat
 * was rewound).
 */
export const GONE_FRESH_TEXT =
  "This chat's Claude Code conversation is not on this server any more (Claude Code deletes conversations it has not used for a while), so Claude Code starts a fresh conversation here with a summary of the chat so far. An earlier conversation of this chat can be picked in Session settings › Claude Code conversation.";

/** Says `REWOUND_FRESH_TEXT` first in the reply. */
function noteRewound(sink: Pick<RelaySink, 'text'>, reply: { spoke: boolean }): void {
  sink.text(`${REWOUND_FRESH_TEXT}\n\n`);
  reply.spoke = true;
}

/** Says `freshConversationText` first in the reply (the run's own words follow it). */
function noteFresh(sink: Pick<RelaySink, 'text'>, reply: { spoke: boolean }, label: string): void {
  sink.text(`${freshConversationText(label)}\n\n`);
  reply.spoke = true;
}

/**
 * Puts the account's conversation back as it was before a run (`prior`; null: it had none), so a conversation the run
 * made and named is not the chat's. Its time goes back too: another account's newer one stays the newest.
 */
export async function restoreResume(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  accountId: string,
  prior: ResumeRow | null,
): Promise<void> {
  if (prior !== null) {
    await saveResumeId(services, owner, sessionId, accountId, prior.engineSessionId, null, prior.updatedAt);
    return;
  }
  await asOwner(services, owner, (db) =>
    db
      .$extendTables<ResumeTables>()
      .deleteFrom('engine_claude_sessions')
      .where('session_id', '=', sessionId)
      .where('account_id', '=', accountId)
      .execute(),
  );
}

export async function saveResumeId(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  accountId: string,
  engineSessionId: string,
  modelId: string | null = null,
  at: Date = services.now(),
): Promise<void> {
  const row = {
    session_id: sessionId,
    account_id: accountId,
    engine_session_id: engineSessionId.slice(0, 200),
    model_id: modelId === null ? null : modelId.slice(0, 200),
    updated_at: at,
  };
  await asOwner(services, owner, (db) =>
    db
      .$extendTables<ResumeTables>()
      .insertInto('engine_claude_sessions')
      .values(row)
      .onConflict((conflict) =>
        conflict.columns(['session_id', 'account_id']).doUpdateSet({
          engine_session_id: row.engine_session_id,
          updated_at: row.updated_at,
          ...(row.model_id === null ? {} : { model_id: row.model_id }),
        }),
      )
      .execute(),
  );
}

/**
 * What Claude Code said, as the session says it to the person: signed out and over the limit are named, with what to
 * do; neither ever moves the turn to the API.
 */
export function plainEngineError(label: string, said: string | null): string {
  const raw = (said ?? '').trim();
  const quoted = raw === '' ? '' : ` (Claude Code said: ${raw.slice(0, 300)})`;
  if (/not logged in|log ?in|invalid api key|authenticat|oauth|credentials|unauthori[sz]ed|\b401\b/i.test(raw))
    return `${label} is signed out of Claude Code on this machine. Sign it in under Settings › Claude Code accounts, then send this again: the chat goes on where it was, and there is no need to remove the account. Nothing ran on the API instead.${quoted}`;
  if (/usage limit|rate.?limit|limit reached|quota|too many requests|\b429\b|overloaded/i.test(raw))
    return `${label} has reached its Claude usage limit. The session waits until the account resets (or pick another account for this project); nothing ran on the API instead.${quoted}`;
  return `Claude Code, as ${label}, stopped with an error${quoted === '' ? '.' : `:${quoted.slice(1)}`}`;
}

/**
 * How long until the account resets, as words (zone-neutral: a saved instant rendered as an absolute time would
 * read as UTC on every screen, 2026-12-13); the exact instant stays on the contract (`ranOut.until`) for
 * the UI to render in the browser's own zone.
 */
const resetsInWords = (until: Date, now: Date): string => {
  const minutes = Math.max(0, Math.round((until.getTime() - now.getTime()) / 60_000));
  if (minutes === 0) return 'now';
  if (minutes === 1) return 'in 1 minute';
  if (minutes < 60) return `in ${String(minutes)} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours === 1) return 'in about 1 hour';
  if (hours < 48) return `in about ${String(hours)} hours`;
  return `in about ${String(Math.round(hours / 24))} days`;
};
const resetsText = (until: Date | null, now: Date = new Date()): string =>
  until === null ? '' : ` (it resets ${resetsInWords(until, now)})`;

/**
 * What a turn that ran the account out says, by the project's "when the account runs out" setting. Never another
 * Claude account: the work either stops, keeps the binary (its own extra usage), or goes to this app's agent.
 */
export function ranOutText(label: string, whenOut: ClaudeWhenOut, until: Date | null): string {
  const resets = resetsText(until);
  switch (whenOut) {
    case 'api':
      return `Claude account ${label} ran out${resets}; continuing on the API: your next message runs on ${brand.app.name}'s agent, billed to this project's API accounts (its model chain), until the account resets.`;
    case 'extra-usage':
      return `Claude account ${label} ran out${resets}, and its own extra usage did not cover this either (turn it on in Claude Code for that account). Nothing ran on the API instead.`;
    case 'stop':
      return `Claude account ${label} ran out${resets}. This project is set to stop and tell you: it waits until the account resets (or choose "continue on the API" in Settings › Claude Code accounts). Nothing ran on the API instead.`;
  }
}

/**
 * Whether this person's next turn in `projectId` goes to the API because its Claude account is out and the project
 * says to continue there (`whenOut: api`): the account and until when; null otherwise (Claude Code runs as usual).
 */
export async function claudeWaterfallOf(
  services: AppServices,
  owner: SessionOwner,
  projectId: string,
  engine: Extract<ClaudeSessionEngine, { kind: 'claude-code' }>,
): Promise<{ readonly accountId: string; readonly label: string; readonly until: Date } | null> {
  const actor = actorOfOwner(owner);
  if (actor === null) return null;
  const env = accountsEnv(services);
  const until = await claudeOutUntil(env, engine.accountId);
  if (until === null) return null;
  const prefs = await sessionPrefsOf(env, actor, projectId);
  return prefs.whenOut === 'api' ? { accountId: engine.accountId, label: engine.label, until } : null;
}

/** The line a turn on the API starts with while the project's Claude account is out. */
export const waterfallNotice = (label: string, until: Date, now: Date = new Date()): string =>
  `Claude account ${label} ran out; continuing on the API until it resets ${resetsInWords(until, now)}.`;

/**
 * After a run that ran the account out: the account is marked out until it resets (or an hour, when Claude Code did
 * not say), and the turn says so by the project's setting.
 */
export async function afterRanOut(
  services: AppServices,
  owner: SessionOwner,
  projectId: string,
  engine: { readonly accountId: string; readonly label: string },
  resetsAt: string | null,
): Promise<{ readonly whenOut: ClaudeWhenOut; readonly text: string }> {
  const env = accountsEnv(services);
  const { until } = await markClaudeOut(env, engine.accountId, resetsAt);
  const actor = actorOfOwner(owner);
  const whenOut = actor === null ? 'stop' : (await sessionPrefsOf(env, actor, projectId)).whenOut;
  return { whenOut, text: ranOutText(engine.label, whenOut, resetsAt === null ? null : until) };
}

/** Whether a finished run ran the account out (its own signal, or a failure whose words are the limit message). */
export const limitOf = (summary: RelaySummary): { readonly resetsAt: string | null } | null =>
  summary.limit ?? (summary.state === 'failed' && summary.error !== null ? usageLimitOf(summary.error) : null);

const refusalText = (label: string, refused: EngineRefused): string => {
  switch (refused.reason) {
    case 'not-signed-in':
      return plainEngineError(label, 'not logged in');
    case 'not-installed':
      return 'Claude Code isn’t installed on this machine, so this project’s Claude account cannot run here. Install it (the serve image ships it), or run this project on the app’s agent.';
    case 'wrong-kind':
    case 'no-account':
      return `${label} cannot run Claude Code in this project now: pick its Claude account again in Settings › Claude Code accounts.`;
  }
};

/**
 * Asks the session's person about one action of a lent tool (./engine-run-tools.ts): a card in the reply `runKey` (in
 * the session `sessionId`), settled on the reply once answered. `label`: who asked (a crew member), after the target.
 */
export function runAsker(
  services: AppServices,
  runKey: string,
  sessionId: string,
  filing: PromptFiling,
  sink: Pick<RelaySink, 'card'>,
  label: string | null = null,
): RunAsker {
  return async (action, escalation, signal) => {
    const target = escalation === null ? action.target : `${action.target} (why: ${escalation})`;
    const card: PermissionRequestPart = {
      type: 'permission_request',
      id: randomUUID(),
      action:
        action.effect === 'execute' || action.effect === 'control'
          ? 'execute'
          : action.effect === 'vcs'
            ? 'vcs'
            : 'edit',
      tool: action.tool,
      target: label === null ? target : `${target} — ${label}`,
      cwd: null,
      sessionRule: action.sessionRule ?? '',
      options: ['allow_once', 'deny'],
      status: 'pending',
      decision: null,
    };
    const decision = await waitForPerson(services, runKey, sessionId, card, filing, signal);
    sink.card({ ...card, status: decision === 'deny' ? 'denied' : 'allowed', decision });
    return decision;
  };
}

/**
 * Starts a reply's turn on Claude Code as `engine`'s account. Returns once the turn is registered (its events then
 * follow, as for any reply); a turn that cannot start is saved as failed with the reason said plainly.
 */
export async function startOnClaudeCode(
  services: AppServices,
  principal: Principal,
  asked: AgentSession,
  runKey: string,
  content: string,
  choice: { readonly modelId?: string; readonly effort?: CodeEffort },
  engine: Extract<ClaudeSessionEngine, { kind: 'claude-code' }>,
  runTools: EngineRunToolsFor,
  extras: EngineTurnExtras = {},
): Promise<void> {
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  // A chat with no project that works in a project runs in that project's folder with its tools (./working-project.ts).
  const { session } = await turnPlaceOf(services, principal, asked);
  const live = liveTurnsOf(services);
  const controller = live.open(runKey, session.id, owner);
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  const turnId = randomUUID();
  const base: Turn = {
    id: turnId,
    sessionId: session.id,
    status: 'running',
    input: content,
    steps: [],
    startedAt: services.now().getTime(),
    endedAt: null,
    error: null,
  };
  live.emit(runKey, { type: 'turn.started', turnId, sessionId: session.id });
  const { sink, finalSteps, mark } = transcriptOf(services, runKey, turnId);
  // Messages the person sends while it works (./steers.ts): written to Claude Code as they come, once it runs.
  const steers = steersOf(services);
  // …and kept in the turn's record as each lands: the person's words while the turn still runs (./steers.ts).
  const landedSteers = landedSteersOf(
    base,
    (turn) => store.saveTurn(turn),
    (error: unknown) => {
      services.log.warn({ err: error, sessionId: session.id }, 'sessions: a landed message was not kept in the turn');
    },
  );
  let detachSteers = (): void => undefined;
  const detachStop = (): void => undefined;
  let detachMode = (): void => undefined;
  // Whether the reply said anything: a failure it ends with is said in its own words only after nothing else was.
  const reply = { spoke: false };
  const filing = { principal, session: { id: session.id, title: session.title } };
  const failed = (error: string): RelaySummary => ({
    engineSessionId: null,
    state: 'failed',
    error,
    reportedCostUsd: null,
    cards: 0,
  });
  const work = (async (): Promise<Turn> => {
    await store.saveTurn(base);
    await store.updateSession(session.id, { status: 'running' });
    let summary: RelaySummary;
    let ranOut = false;
    let bridge: ToolsBridge | null = null;
    let native: EngineRunTools | null = null;
    let resumeSaved: Promise<void> = Promise.resolve();
    // What this account's conversation was before the run, and what the run was asked to resume (set as it starts).
    const conversation: { prior: ResumeRow | null; resumed: string | null; forking: boolean; made: string | null } = {
      prior: null,
      resumed: null,
      forking: false,
      made: null,
    };
    // What the run itself said and did (not this app's own notes): a failed one that did nothing is never the chat's.
    const ran = { said: '', tools: 0 };
    try {
      // Stopped before it began (a Stop pressed while the reply was being started, ./live.ts): nothing is set up.
      controller.signal.throwIfAborted();
      const install = await claudeCodeInstall(services);
      if (!install.installed) throw new EngineRefused('not-installed');
      // A projectless chat has no project folder: it runs in its own empty private folder (./engine-files.ts), made
      // here on its first turn, never a project and never git.
      const projectless = await isChatsContainer(services, session.projectId);
      const { project, focus } = projectless
        ? { project: { dir: chatFolderOf(services, session.id) }, focus: { focusPath: null, areaId: null } }
        : await withTenant(services.db, owner, async (db) => ({
            project: await openForCode(db, services, principal, session.projectId, 'work'),
            focus: await sessionFocusOf(db, session.id),
          }));
      await mkdir(project.dir, { recursive: true, ...(projectless ? { mode: 0o700 } : {}) });
      // Where the run works: the session's own lane's worktree when it has one (./own-lane.ts), at every turn and on
      // every resume, else the project's folder. Claude Code keeps a conversation by the folder it ran in, so one that
      // ran elsewhere before is carried here first (./claude-transcript-move.ts).
      const root = 'id' in project ? await sessionTreeDir(services, project, session.id) : project.dir;
      // A write `/mcp` asks the person about (`wipe_worktree`) is one more card in this session, whatever its mode.
      const approve: RunApprover = async ({ tool, title }) => {
        const card: PermissionRequestPart = {
          type: 'permission_request',
          id: randomUUID(),
          action: actionOf(tool),
          tool: `mcp.${tool}`,
          target: title,
          cwd: null,
          sessionRule: `mcp.${tool}`,
          options: ['allow_once', 'deny'],
          status: 'pending',
          decision: null,
        };
        const decision = await waitForPerson(services, runKey, session.id, card, filing, controller.signal);
        sink.card({ ...card, status: decision === 'deny' ? 'denied' : 'allowed', decision });
        return decision !== 'deny';
      };
      // Without a project, the tools that read or change the project itself are not lent.
      const mcp = memoryToolsForRun(
        services,
        principal,
        { sessionId: session.id, projectId: session.projectId },
        approve,
      ).filter((tool) => !projectless || !PROJECT_ONLY_MCP_TOOLS.has(tool.name));
      // Every other tool this app's agent has in this session (the swarm, the machines and their screens, the crew, …),
      // each through the session's gate, its questions cards here (./engine-run-tools.ts).
      // The model this run is on, as Claude Code says at `init` (else the person's pick): the crew's parent-alone price.
      let reportedModel: string | null = null;
      native = await runTools({
        session,
        root: session,
        runKey,
        task: content,
        parentModel: () => claudeParentModelId(reportedModel ?? claudeCodeModelOf(choice.modelId)),
        emit: (event) => {
          live.emit(runKey, event);
        },
        ask: runAsker(services, runKey, session.id, filing, sink),
        reply: true,
        taken: new Set(mcp.map((tool) => tool.name)),
        // Its prompt names the lent tools as Claude Code shows them (`mcp__app__report_issue`).
        toolPrefix: `mcp__${TOOLS_SERVER}__`,
        // Started in Auto: Claude Code's classifier judges each action before it reaches a tool's gate.
        engineJudges: session.mode === 'auto',
      });
      const tools = [...mcp, ...native.tools];
      // The conversation it ran last (./claude-account-carry.ts): this account's own, or another account's copied here
      // (the chat's account changed: its pick, or the project's), or, when that copy cannot be made, a fresh one that
      // says so in the reply.
      const rowsBefore = owner.orgId === null ? [] : await resumeRowsOf(services, owner, session.id);
      // This account's conversation before the run: put back if the run fails before it answers (below).
      conversation.prior = rowsBefore.find((row) => row.accountId === engine.accountId) ?? null;
      // The conversation of an account removed since (its resume row went with it) is still the chat's.
      const leftBehind = await conversationLeftBehind(services, owner, session.id);
      const plan =
        owner.orgId === null
          ? ({ kind: 'fresh' } as const)
          : await resumePlan(leftBehind === null ? rowsBefore : [leftBehind, ...rowsBefore], engine.accountId, {
              configOf: (accountId) => accountFolders(enginesRoot(services), owner.orgId ?? '', accountId).config,
              save: (id) => saveResumeId(services, owner, session.id, engine.accountId, id),
            });
      // Its own conversation, unless its file is gone from the account's folder: a fresh one that says why.
      const gone =
        plan.kind === 'own' &&
        owner.orgId !== null &&
        (await transcriptFileOf(
          accountFolders(enginesRoot(services), owner.orgId, engine.accountId).config,
          plan.resumeId,
        )) === null;
      let resumeId = (plan.kind === 'own' && !gone) || plan.kind === 'carried' ? plan.resumeId : null;
      // A rewind since the last turn (./claude-rewind.ts): the conversation continues from a fork of it kept through the
      // newest kept turn, brought to this account when another one's folder holds it, or, when that cannot be done here
      // (no copy holds that turn, an older binary), starts fresh with the handoff, which the reply says first.
      const rewound = await pendingClaudeRewind(services, owner, session.id);
      let resumeAt: string | undefined;
      if (
        rewound?.kind === 'fork' &&
        owner.orgId !== null &&
        resumesAt(install.version) &&
        (await bringForkedConversation(services, owner.orgId, engine.accountId, rewound, (id) =>
          saveResumeId(services, owner, session.id, engine.accountId, id),
        ))
      ) {
        resumeId = rewound.engineSessionId;
        resumeAt = rewound.entryId;
      }
      if (plan.kind === 'lost' && resumeAt === undefined) noteFresh(sink, reply, engine.label);
      if (gone && resumeAt === undefined) {
        sink.text(`${GONE_FRESH_TEXT}\n\n`);
        reply.spoke = true;
      }
      // Every fresh start of a chat that ran on Claude Code before is on the record, with why.
      if (resumeAt === undefined && (plan.kind === 'lost' || gone || rewound !== null))
        services.log.warn(
          { sessionId: session.id, accountId: engine.accountId, plan: plan.kind, gone, rewound: rewound?.kind ?? null },
          'sessions: a chat starts a fresh Claude Code conversation from a summary',
        );
      if (rewound !== null && resumeAt === undefined) {
        resumeId = null;
        if (plan.kind !== 'lost' && !gone) noteRewound(sink, reply);
      }
      // Its conversation resumes from the folder it works in now (a lane ended, or began, since it ran; a chat with no
      // project moved to work in a project, or back: ./working-project.ts).
      if (resumeId !== null && owner.orgId !== null)
        await keepConversationAt(
          accountFolders(enginesRoot(services), owner.orgId, engine.accountId).config,
          resumeId,
          root,
        ).catch((error: unknown) => {
          services.log.warn(
            { err: error, sessionId: session.id },
            'sessions: a Claude Code conversation was not carried',
          );
        });
      const files = await prepareEngineFiles(services, session.id, turnId, extras.files ?? []);
      // What the run is told first: what a turn of this app's agent starts from (the notes recalled for this message
      // and, on a fresh Claude Code session, the project documents, the last handoff among them; the attached files
      // outside the checkout), what this app's agent did that Claude Code has not seen, and where this session works
      // and who else works in the project (./arrival.ts) first.
      const messageFor = async (fresh: boolean): Promise<string> => {
        const context = await turnContextOf(services, principal, session, content, {
          fresh,
          documents: !projectless,
          toolNames: tools.map((tool) => tool.name),
          extras,
          signal: controller.signal,
        });
        const handoff = /^\/compact(\s|$)/.test(content.trim())
          ? null
          : await claudeHandoffFor(services, principal, session, { fresh, signal: controller.signal });
        const carried: typeof context = {
          ...context,
          sections: [
            ...arrivalNotesOf(services, session.id),
            ...(handoff === null ? [] : [handoff]),
            ...context.sections,
          ],
        };
        return turnMessage(
          withParentRequest(
            content,
            parentRequestFor(
              content,
              tools.map((tool) => tool.name),
            ),
          ),
          carried,
          files.lines,
        );
      };
      // The memory block scoped to the area the session works in (its focus), never every area's pins.
      // With what the lent tools need it told (parent by request, ./claude-parent.ts), after the memory and instructions.
      const systemPrompt = withRunPrompt(
        await claudeContextFor(services, principal, session.projectId, {
          engine: !projectless,
          focusPath: focus.focusPath,
        }),
        projectless
          ? [native.prompt, PROJECTLESS_RUN_NOTE].filter((text) => text !== null).join('\n\n')
          : native.prompt,
      );
      const modeNow = async () => (await store.getSession(session.id))?.mode ?? 'plan';
      let planOnly = session.mode === 'plan';
      const recentActions: string[] = [];
      // What arrives for the session between the run's steps reaches it through the bridge's hooks (as context).
      const delivery = native.delivery ?? null;
      bridge =
        tools.length === 0
          ? null
          : await ToolsBridge.open(tools, () => planOnly, delivery === null ? {} : { delivery });
      const ultracode = await ultracodeOf(services, owner, session.id);
      // Each run starts in the chat's mode as it is NOW: one started again within the turn (a rewound or carried
      // conversation Claude Code refused) after the person switched the mode must not take the turn's starting one.
      const runOn = async (resume: string | null, message: string, at?: string) => {
        conversation.resumed = resume;
        conversation.forking = resume !== null && at !== undefined;
        conversation.made = null;
        ran.said = '';
        ran.tools = 0;
        return runOnce(resume, message, at);
      };
      const runOnce = async (resume: string | null, message: string, at?: string) =>
        startEngineRun(
          {
            env: accountsEnv(services),
            actor: actorOf(principal),
            accountsRoot: enginesRoot(services),
            binaries: { ...DEFAULT_BINARIES, 'claude-code': services.config.CLAUDE_CODE_BINARY },
            costs: (recorded) => safeCosts(services, recorded, session.id),
            ...(bridge === null ? {} : { toolServer: bridge }),
            ...(systemPrompt === null ? {} : { systemPrompt }),
            ...(files.dir === null ? {} : { addDirs: [files.dir] }),
          },
          {
            engine: 'claude-code',
            timeZone: await personTimeZone(services.db, principal.userId),
            projectId: session.projectId,
            sessionId: session.id,
            root,
            mode: (await store.getSession(session.id))?.mode ?? session.mode,
            modelId: claudeCodeModelOf(choice.modelId),
            ...(choice.effort === undefined ? {} : { effort: engineEffort(choice.effort) }),
            ...(ultracode ? { ultracode: true } : {}),
            // The account this chat's turn is for (its pick, else the project's): never re-read from the project.
            account: { accountId: engine.accountId, billed: engine.billed },
            resumeId: resume,
            ...(resume === null || at === undefined ? {} : { resumeAt: at }),
            context: session.ledger,
            message,
            ...(files.images.length === 0 ? {} : { images: files.images }),
          },
          {
            // Known as soon as Claude Code names its session: the transcript reader then never takes this run's file
            // for a terminal's (./claude-transcripts.ts).
            sink: {
              ...sink,
              text: (delta) => {
                if (delta.trim() !== '') reply.spoke = true;
                if (ran.said.length < 2_000) ran.said += delta;
                sink.text(delta);
              },
              // Background agents still out after an answer: the turn is busy while they work (the supervisor).
              background: (running) => {
                live.setBackground(session.id, running, services.now().getTime());
              },
              // A message the person sent mid-turn landed (Claude Code echoed it): it shows there in the reply.
              landed: () => {
                landedSteers.land(steers.landed(runKey, session.id, mark()));
              },
              tool: (name, target, ok, detail, call) => {
                ran.tools += 1;
                // The rewind is taken once its conversation does work, not at the run's end: a restart may come first.
                if (ran.tools === 1 && rewound !== null)
                  clearClaudeRewind(services, owner, session.id).catch((error: unknown) => {
                    services.log.warn(
                      { err: error, sessionId: session.id },
                      'sessions: a taken rewind was not cleared',
                    );
                  });
                recentActions.push(`${name} ${target}`.slice(0, 200));
                if (recentActions.length > 8) recentActions.shift();
                sink.tool(name, target, ok, detail, call);
              },
              started: (engineSessionId, modelId) => {
                reportedModel = modelId ?? reportedModel;
                conversation.made ??= engineSessionId;
                resumeSaved = saveResumeId(
                  services,
                  owner,
                  session.id,
                  engine.accountId,
                  engineSessionId,
                  modelId,
                ).catch((error: unknown) => {
                  services.log.warn({ err: error, sessionId: session.id }, 'sessions: the Claude Code id was not kept');
                });
              },
            },
            ...(extras.onPlanApproved === undefined ? {} : { onPlanApproved: extras.onPlanApproved }),
            decide: (() => {
              // Auto is Claude Code's own classifier (2026-11-28): what it still asks about comes to the person, with
              // no reviewer model of this app in between (that would bill the API pools from a Claude account). Reads and
              // the session's remembered allows still run, and the screens still name why they escalate.
              const asked = autoReviewedDecide({
                mode: modeNow,
                reviewer: null,
                clock: {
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
                },
                session,
                root,
                task: content,
                recent: () => recentActions,
                askPerson: (card) => waitForPerson(services, runKey, session.id, card, filing, controller.signal),
                allowed: (card) => {
                  services.log.info(
                    { sessionId: session.id, tool: card.tool },
                    'sessions: Auto reviewer allowed a Claude Code action',
                  );
                },
              });
              return async (card) => {
                planOnly = (await modeNow()) === 'plan';
                return asked(card);
              };
            })(),
          },
          controller.signal,
        );
      let run = await runOn(resumeId, await messageFor(resumeId === null), resumeAt);
      let steer = run.steer;
      if (steer !== undefined) detachSteers = steers.attach(runKey, session.id, steer);
      // The person's Stop stops everything, background agents too (2026-12-13: a first Stop that kept the agents let the reply answer again when one reported back). The
      // agents stay resumable (./claude-agents.ts): the chat wakes one with SendMessage when the person asks.
      // The chat's mode switched while it runs reaches Claude Code at once (./claude-live-mode.ts), one switched while
      // it started too.
      detachMode = attachLiveMode(services, session.id, (mode) => run.setMode?.(mode) ?? Promise.resolve());
      const modeAtStart = await modeNow();
      if (modeAtStart !== session.mode) await run.setMode?.(modeAtStart).catch(() => undefined);
      summary = await run.done;
      // Claude Code would not resume the carried conversation under this account (it said nothing yet): the turn
      // starts a fresh one with the handoff instead of failing, and says so.
      // Claude Code would not fork the rewound conversation (said nothing yet): a fresh one with the handoff, said so.
      // Any other failure (signed out, the network) says nothing about the conversation: the rewind stays asked for.
      if (resumeAt !== undefined && !reply.spoke && summary.state === 'failed' && forkRefused(summary.error)) {
        detachSteers();
        noteRewound(sink, reply);
        resumeId = null;
        resumeAt = undefined;
        run = await runOn(null, await messageFor(true));
        steer = run.steer;
        if (steer !== undefined) detachSteers = steers.attach(runKey, session.id, steer);
        summary = await run.done;
      }
      if (plan.kind === 'carried' && !reply.spoke && summary.state === 'failed' && resumeRefused(summary.error)) {
        detachSteers();
        noteFresh(sink, reply, engine.label);
        resumeId = null;
        run = await runOn(null, await messageFor(true));
        steer = run.steer;
        if (steer !== undefined) detachSteers = steers.attach(runKey, session.id, steer);
        summary = await run.done;
      }
      // A run that did not answer never replaces the chat's conversation (2026-12-13, Chat One: the usage limit
      // answers from a conversation of its own, and the next reply started from a summary; 2026-12-24: so did a failed
      // sign-in after a rewind). The one the run was to continue is put back, and a rewind stays asked for.
      const dropUnanswered = async (made: string | null): Promise<void> => {
        if (made === null || made === conversation.resumed) return;
        await resumeSaved;
        if (conversation.resumed !== null && !conversation.forking)
          await saveResumeId(services, owner, session.id, engine.accountId, conversation.resumed);
        else await restoreResume(services, owner, session.id, engine.accountId, conversation.prior);
        // Nor anybody's (2026-12-15): known to the
        // transcript reader as read and of no chat, or its file came back as a terminal's chat.
        if (owner.orgId !== null)
          await retireClaudeTranscript(
            services,
            owner,
            {
              accountId: engine.accountId,
              configDir: accountFolders(enginesRoot(services), owner.orgId, engine.accountId).config,
            },
            made,
          ).catch((error: unknown) => {
            services.log.warn(
              { err: error, sessionId: session.id },
              'sessions: a failed run’s Claude Code transcript was not retired',
            );
          });
      };
      const limit = limitOf(summary);
      if (limit !== null) {
        // TODO(recovery): release the account's hold on a successful turn (next slice)
        const out = await afterRanOut(services, owner, session.projectId, engine, limit.resetsAt);
        // A usage limit puts the account off automation until its reset (an unknown reset stays held until a
        // successful use or a manual reset), and schedules the chat's own recovery when it wants one
        // (2026-12-13). The 5-minute runAt is the design's fixed delay; the runtime reschedules at the real reset
        // when the pick says so. No try/catch: a scheduling failure is a failed turn, as this path already handles.
        const resetAt = limit.resetsAt === null ? null : new Date(limit.resetsAt);
        const usableReset = resetAt !== null && !Number.isNaN(resetAt.getTime()) ? resetAt : null;
        await holdAccount(services, engine.accountId, usableReset, new Date());
        const settings = await asOwner(services, owner, (db) => recoverySettingsOf(db, session.id));
        if (settings.autoResume || settings.accountCycling)
          await scheduleRecovery(services, owner, session.id, {
            runAt: new Date(Date.now() + 5 * 60_000),
            accountId: engine.accountId,
            failedTurnId: turnId,
          });
        // The picked Claude model could not answer and nothing ran in its place (only `whenOut: api`, the person's
        // own setting, moves later work to the API): the reply says so and offers Retry, as on this app's agent.
        ranOut = out.whenOut !== 'api';
        // A fork (or a fresh one) that worked before the limit is the chat's: its work is nowhere else.
        const worked =
          ran.tools > 0 && (conversation.forking || conversation.resumed === null) ? conversation.made : null;
        if (worked === null) await dropUnanswered(summary.engineSessionId);
        summary = { ...summary, state: 'failed', error: out.text, engineSessionId: worked };
      } else if (summary.state === 'failed') {
        // Failed before it answered (signed out, the network): its own words are only the error.
        const said = ran.said.trim();
        const answered = ran.tools > 0 || (said !== '' && !(summary.error ?? '').includes(said.slice(0, 200)));
        if (!answered && summary.engineSessionId !== conversation.resumed) {
          await dropUnanswered(summary.engineSessionId);
          summary = { ...summary, engineSessionId: null };
        }
        summary = { ...summary, error: plainEngineError(engine.label, summary.error) };
      }
    } catch (error) {
      // Stopped while it was set up (the person's Stop during the warm-up): the turn ends stopped, never failed.
      summary = controller.signal.aborted
        ? { engineSessionId: null, state: 'stopped', error: null, reportedCostUsd: null, cards: 0 }
        : failed(
            error instanceof EngineRefused
              ? refusalText(engine.label, error)
              : error instanceof HttpError
                ? error.message
                : plainEngineError(engine.label, error instanceof Error ? error.message : null),
          );
    } finally {
      detachSteers();
      detachStop();
      detachMode();
      live.setBackground(session.id, false, 0);
      await bridge?.close();
      await native?.close();
    }
    // A run that ended failed says why in the reply, live, as this app's agent does for a picked model that could
    // not answer (../engine/model-port.ts): its words were only in the saved turn, so the live view showed the
    // general error and Claude Code's own ("…has reached its Claude usage limit…") only after a refresh (2026-11-28).
    if (summary.state === 'failed' && summary.error !== null)
      sink.text(reply.spoke ? `\n\n${summary.error}` : summary.error);
    await resumeSaved;
    if (summary.engineSessionId !== null) {
      await saveResumeId(services, owner, session.id, engine.accountId, summary.engineSessionId);
      // A Stop stops the reply, never the person's background agents (./claude-agents.ts): Claude Code marked them
      // stopped by the user; they are made resumable again.
      if (owner.orgId !== null)
        await releaseStoppedAgents(
          accountFolders(enginesRoot(services), owner.orgId, engine.accountId).config,
          summary.engineSessionId,
          base.startedAt,
        ).catch((error: unknown) => {
          services.log.warn({ err: error, sessionId: session.id }, 'sessions: background agents were not released');
        });
      // A rewind is taken once its conversation was made (the fork, or the fresh one).
      await clearClaudeRewind(services, owner, session.id).catch((error: unknown) => {
        services.log.warn({ err: error, sessionId: session.id }, 'sessions: a taken rewind was not cleared');
      });
      // What the relay saved is this session's already: the reader takes only what a terminal adds later.
      if (owner.orgId !== null)
        await consumeClaudeTranscript(
          services,
          owner,
          {
            accountId: engine.accountId,
            configDir: accountFolders(enginesRoot(services), owner.orgId, engine.accountId).config,
          },
          summary.engineSessionId,
          session.id,
        ).catch((error: unknown) => {
          services.log.warn(
            { err: error, sessionId: session.id },
            'sessions: a Claude Code transcript was not marked read',
          );
        });
    }
    const turn: Turn = {
      ...base,
      status: summary.state,
      steps: finalSteps(null),
      endedAt: services.now().getTime(),
      error: summary.state === 'failed' ? (summary.error ?? 'the turn failed') : null,
      ...(summary.state === 'failed' && ranOut ? { failureCode: 'model_unavailable' as const } : {}),
      ...(await landedSteers.close()),
    };
    await store.saveTurn(turn);
    // Claude Code has now seen the session through this turn (a failed turn reached nothing it keeps), and the entry of
    // its transcript the turn ended on is kept for a later rewind to fork from (./claude-rewind.ts).
    if (summary.state !== 'failed') {
      await markSeenThrough(services, owner, session.id, turnId).catch((error: unknown) => {
        services.log.warn({ err: error, sessionId: session.id }, 'sessions: the Claude Code handoff mark was not kept');
      });
      if (summary.engineSessionId !== null)
        await keepTurnPoint(
          services,
          owner,
          { sessionId: session.id, turnId },
          { accountId: engine.accountId, engineSessionId: summary.engineSessionId },
        );
    } else if (summary.engineSessionId !== null || (conversation.resumed !== null && !conversation.forking))
      // A failed turn's work is in the conversation too (a limit after an hour of it): a rewind may keep it.
      await keepTurnPoint(
        services,
        owner,
        { sessionId: session.id, turnId },
        { accountId: engine.accountId, engineSessionId: summary.engineSessionId ?? conversation.resumed ?? '' },
      );
    await store.updateSession(session.id, { status: 'idle' });
    // One memory: a turn on Claude Code is learned from like any session's (its exclusion rules apply then), and it
    // ends as a turn of this app's agent ends (A2b.2): the project's handoff for the next session, written unless the
    // run wrote its own (`update_project_document`), and, where activity recording runs, the turn's insights.
    // (The hosting's turn end queues the learner itself where the documents run, ./wiring.ts › `turnEnded`.)
    // (A projectless chat has no project to hand off in.)
    const ends = (await isChatsContainer(services, session.projectId)) ? undefined : hostingOf(services).turnEnded;
    if (ends === undefined || !modulesRun(services, ['memory', 'memory-documents']))
      queueSessionLearning(services, principal, session, turn);
    await Promise.resolve(ends?.(principal, session, turn)).catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: session.id }, 'sessions: the turn end could not be recorded');
    });
    return turn;
  })();
  void work
    .then((turn) => {
      live.emit(runKey, { type: 'turn.ended', turn });
    })
    .catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: session.id }, 'sessions: a turn on Claude Code failed to run');
      live.emit(runKey, {
        type: 'turn.ended',
        turn: { ...base, status: 'failed', endedAt: services.now().getTime(), error: 'the turn failed to run' },
      });
    })
    .finally(() => {
      live.release(runKey, session.id);
      // A lane waiting on the project folder may merge now (../lanes/merge-back.ts).
      if (modulesRun(services, ['lanes'])) mergeBackOf(services).turnEnded(session.projectId, session.id);
    });
}
