/**
 * One outside-engine run, end to end (A4e.4, A4e.9): the run's account (strict, ./accounts.ts), its sign-in, the
 * adapter, and the relay to the session's transcript, cards and ledger. The sessions server calls this when a
 * session's engine is Claude Code or OpenCode (that wiring is the sessions lane's; this is what it calls).
 */
import type {
  EngineEffort,
  EngineEvent,
  EngineHandle,
  ExternalEngineKind,
  ExternalEnginePort,
  LedgerContext,
  Mode,
  PersonDecision,
} from '@cuckcode/agent-runtime';
import type { PermissionRequestPart } from '../../../src/api/contract/index.ts';
import { accountsDb } from '../accounts/repo.ts';
import { ParkedError, spendParkMessage } from '../accounts/billing.ts';
import { checkSpend } from '../spend-limits/check.ts';
import type { AccountsEnv, Actor } from '../accounts/service.ts';
import { accountSignIns, engineAccountFor } from './accounts.ts';
import {
  ClaudeCodeEngine,
  keepsBackgroundTasks,
  takesImages,
  takesLiveMode,
  type EngineAdapterOptions,
} from './claude-code.ts';
import { markCodexOut } from '../accounts/codex.ts';
import { CodexEngine } from './codex.ts';
import type { StreamImage } from './claude-stream.ts';
import { ledgerCosts } from './ledger.ts';
import { OpenCodeEngine } from './opencode.ts';
import { relayRun, type RelaySink, type RelaySummary, type ReportedCostSink } from './relay.ts';
import type { EngineSignInPort } from './sign-in.ts';
import { claudeCodeGate } from '../governance/gates.ts';
import { EventChannel } from './process.ts';
import type { RunToolServer } from './tools-bridge.ts';
import { personTimeNote } from '../../core/time-zone.ts';

// The signal may have fired during the awaits above, which the checker cannot see from the earlier narrowing.
const abortedNow = (signal: AbortSignal): boolean => signal.aborted;

export interface EngineBinaries {
  readonly 'claude-code': string;
  readonly opencode: string;
  /** Absent: `codex` on PATH (a world made before the Codex harness names only the other two). */
  readonly codex?: string;
}

export const DEFAULT_BINARIES: EngineBinaries = { 'claude-code': 'claude', opencode: 'opencode', codex: 'codex' };

/** How long an answer that came before the run's own message was taken waits for more (./run.ts › oneTurn). */
export const UNTAKEN_GRACE_MS = 2_000;

/** What the reply says when the person's Stop left the run's background agents working (./run.ts › oneTurn). */
export function backgroundSparedText(agents: number): string {
  const one = agents === 1;
  return (
    `Stopped. ${one ? 'Its background agent is' : `Its ${String(agents)} background agents are`} still working and ` +
    `${one ? 'reports' : 'report'} back in this reply when ${one ? 'it finishes' : 'they finish'}. Press Stop again to ` +
    `stop ${one ? 'it' : 'them'} too.`
  );
}

/** The adapter for an engine, signed in through `signIns`. */
export function adapterFor(
  engine: ExternalEngineKind,
  signIns: EngineSignInPort,
  binaries: EngineBinaries = DEFAULT_BINARIES,
  hostEnv: NodeJS.ProcessEnv = process.env,
  seams: Pick<EngineAdapterOptions, 'spawn' | 'redact' | 'confine' | 'toolServer' | 'systemPrompt' | 'addDirs'> = {},
): ExternalEnginePort {
  const options: EngineAdapterOptions = {
    binary: binaries[engine] ?? DEFAULT_BINARIES.codex ?? 'codex',
    signIns,
    hostEnv,
    ...seams,
  };
  switch (engine) {
    case 'claude-code':
      return new ClaudeCodeEngine(options);
    case 'codex':
      return new CodexEngine(options);
    case 'opencode':
      return new OpenCodeEngine(options);
  }
}

export interface EngineRunRequest {
  readonly engine: ExternalEngineKind;
  readonly projectId: string;
  readonly sessionId: string;
  readonly root: string;
  readonly mode: Mode;
  readonly modelId: string | null;
  /** The message's effort (the composer's picker); absent or null: the engine's default. */
  readonly effort?: EngineEffort | null;
  /** Claude Code's Ultracode, the session's switch. */
  readonly ultracode?: boolean;
  /**
   * The account the caller already resolved and checked for this run (a chat's own pick, ../accounts/claude-chat.ts
   * `chatEngineFor`); its sign-in is still opened through the actor's own view (./accounts.ts `accountSignIns`), so an
   * account that is not theirs is refused there. Absent: the project's (`engineAccountFor`).
   */
  readonly account?: { readonly accountId: string; readonly billed: boolean };
  readonly resumeId: string | null;
  /** A rewound conversation: `resumeId` kept through this entry only, as a new engine session (`EngineStart.resumeAt`). */
  readonly resumeAt?: string;
  readonly context: LedgerContext;
  /**
   * One turn (a session's reply, ../sessions/on-claude-code.ts): this message is sent at once, the run's answer to it
   * (its `result`) ends the relay as done, and the engine is then stopped; the next turn resumes it by `resumeId`.
   * Absent: the run relays every message `send` gives it until it ends.
   */
  readonly message?: string;
  /** Pictures sent with `message` (Claude Code only: image content blocks; another engine gets the words alone). */
  readonly images?: readonly StreamImage[];
  /** The engine's own state folder, kept between runs (OpenCode's sessions: `EngineStart.stateDir`). */
  readonly stateDir?: string;
  /** The engine's provider settings (OpenCode's `provider`: `EngineStart.providerConfig`). Never a key. */
  readonly providerConfig?: Readonly<Record<string, unknown>>;
  /**
   * The person's time zone (Settings › region; 2026-12-12): the engine runs with
   * it as `TZ`, so its clock, its dates and the commands it runs read the person's time. Absent: the host's.
   */
  readonly timeZone?: string | null;
}

export interface EngineRunDeps {
  readonly env: AccountsEnv;
  readonly actor: Actor;
  /** The subscription folders' root (./accounts.ts `enginesRoot`). */
  readonly accountsRoot: string;
  readonly binaries?: EngineBinaries;
  readonly hostEnv?: NodeJS.ProcessEnv;
  /** Test seams (a verifier swaps in broken ones to prove its checks fail); never set by the app. */
  readonly chooseAccount?: typeof engineAccountFor;
  readonly signIns?: (base: EngineSignInPort) => EngineSignInPort;
  readonly costs?: (base: ReportedCostSink) => ReportedCostSink;
  readonly adapter?: Pick<EngineAdapterOptions, 'spawn' | 'redact'>;
  /** This app's own tools for the run (./tools-bridge.ts): Claude Code reaches them as one more MCP server. */
  readonly toolServer?: RunToolServer;
  /** Added to Claude Code's system prompt (the memory block, ../sessions/claude-context.ts). */
  readonly systemPrompt?: string;
  /** Folders outside the project the run may read (`--add-dir`: a session's attached files). */
  readonly addDirs?: readonly string[];
}

export interface EngineRun {
  readonly port: ExternalEnginePort;
  readonly handle: EngineHandle;
  readonly accountId: string;
  readonly done: Promise<RelaySummary>;
  /**
   * One turn (`message`) only: a message the person sent while it works (steering), written to the engine now; the
   * turn holds until the engine has taken it (its echo: `RelaySink.landed`). False: the turn no longer takes one (it
   * ended), so the message waits for the next turn.
   */
  readonly steer?: (text: string) => Promise<boolean>;
  /**
   * One Claude Code turn only: the person pressed Stop. While the run's background agents (Agent tool, workflows) work,
   * the first Stop interrupts only the main agent's answer (if one is under way) and leaves them working, as Escape does
   * in Claude Code's terminal; the turn goes on holding for their reports (true). False: nothing to spare (no background
   * agent runs, or Stop was already pressed once on this turn): the caller stops everything.
   */
  readonly personStop?: () => boolean;
  /**
   * Claude Code only: the chat's mode changed while the run works; the running process switches at once (its
   * `set_permission_mode`), not at the next reply (../sessions/claude-live-mode.ts).
   */
  readonly setMode?: (mode: Mode) => Promise<void>;
}

/** Starts the run as the project's account (or throws `EngineRefused`) and relays it until it ends. */
/**
 * A run in the person's time (2026-12-12): their zone as the engine's `TZ`
 * (./sign-in.ts lets it through to the engine's environment), and a line of its prompt saying it and the time now, so
 * it answers in their time, not the host's UTC. No zone: both as they were.
 */
export function inPersonTime(
  zone: string | null,
  hostEnv: NodeJS.ProcessEnv | undefined,
  systemPrompt: string | undefined,
  now: Date,
): { readonly hostEnv: NodeJS.ProcessEnv | undefined; readonly systemPrompt: string | undefined } {
  if (zone === null) return { hostEnv, systemPrompt };
  return {
    hostEnv: { ...(hostEnv ?? process.env), TZ: zone },
    systemPrompt: [systemPrompt, personTimeNote(zone, now)].filter((text) => text !== undefined).join('\n\n'),
  };
}

export async function startEngineRun(
  deps: EngineRunDeps,
  request: EngineRunRequest,
  relay: {
    readonly sink: RelaySink;
    readonly decide: (card: PermissionRequestPart) => Promise<PersonDecision>;
    /** The person approved the engine's plan: the session leaves Plan (./relay.ts RelayOptions.onPlanApproved). */
    readonly onPlanApproved?: () => Promise<void>;
  },
  signal: AbortSignal,
): Promise<EngineRun> {
  // The spend limits (server/features/spend-limits): an outside engine's cost is known only after its run, so a
  // reached Stop limit refuses the NEXT run; a downgrade has no cheaper engine to move to and only warns, like warn.
  const spend = await checkSpend(
    { db: deps.env.db, key: deps.env.key, now: deps.env.now },
    {
      orgId: deps.actor.orgId,
      userId: deps.actor.userId,
      projectId: request.projectId,
      role: 'coder',
      featureKey: `engine.${request.engine}`,
      sessionId: request.sessionId,
    },
  );
  if (spend.kind === 'stop')
    throw new ParkedError(
      'spend-limit',
      spend.park.resetsAt,
      spendParkMessage(spend.park, spend.limit.scopeKind),
      spend.park,
    );
  // Stopped while it was being started (the person's Stop during the warm-up, ../sessions/live.ts): nothing is started.
  if (signal.aborted) return stoppedBeforeStart(request);
  // A4b.4: a project (or org) that blocks the Claude Code bridge never starts it; the trail records the run (A4b.2).
  const governed =
    request.engine === 'claude-code' ? await claudeCodeGate(deps.env.db, deps.actor, request, deps.env.now) : null;
  const choose = deps.chooseAccount ?? engineAccountFor;
  const account = request.account ?? (await choose(deps.env, deps.actor, request.engine, request.projectId));
  const base = accountSignIns(deps.env, deps.actor, deps.accountsRoot);
  const { hostEnv, systemPrompt } = inPersonTime(
    request.timeZone ?? null,
    deps.hostEnv,
    deps.systemPrompt,
    deps.env.now(),
  );
  const port = adapterFor(request.engine, deps.signIns?.(base) ?? base, deps.binaries, hostEnv, {
    ...deps.adapter,
    ...(deps.toolServer === undefined ? {} : { toolServer: deps.toolServer }),
    ...(systemPrompt === undefined ? {} : { systemPrompt }),
    ...(deps.addDirs === undefined || deps.addDirs.length === 0 ? {} : { addDirs: deps.addDirs }),
  });
  const handle = await port.start(
    {
      engine: request.engine,
      sessionId: request.sessionId,
      root: request.root,
      mode: request.mode,
      accountId: account.accountId,
      modelId: request.modelId,
      ...(request.effort === undefined || request.effort === null ? {} : { effort: request.effort }),
      // Carried, not rebuilt away (2026-11-28: this copy left it out, so the session's Ultracode never reached Claude
      // Code's arguments).
      ...(request.ultracode === true ? { ultracode: true } : {}),
      ledger: request.context,
      resumeId: request.resumeId,
      ...(request.resumeAt === undefined ? {} : { resumeAt: request.resumeAt }),
      // Carried by name, as `ultracode` is: a copy that rebuilt this object without them would run OpenCode afresh.
      ...(request.stateDir === undefined ? {} : { stateDir: request.stateDir }),
      ...(request.providerConfig === undefined ? {} : { providerConfig: request.providerConfig }),
    },
    signal,
  );
  // Stopped while the engine started: an abort listener the adapter added after it fired would never run.
  if (abortedNow(signal)) void port.stop(handle, { force: true }).catch(() => undefined);
  await governed?.done();
  const label =
    (
      await accountsDb(deps.env.db)
        .selectFrom('ai_accounts')
        .select('label')
        .where('id', '=', account.accountId)
        .executeTakeFirst()
    )?.label ?? null;
  const recorded = ledgerCosts(deps.env.db, {
    orgId: deps.actor.orgId,
    userId: deps.actor.userId,
    projectId: request.projectId,
    accountLabel: label,
    context: request.context,
    now: deps.env.now,
  });
  const costs = deps.costs?.(recorded) ?? recorded;
  const turn =
    request.message === undefined ? null : await oneTurn(port, handle, request.message, request.images ?? [], signal);
  const relayed = relayRun(turn?.port ?? port, turn?.handle ?? handle, {
    sink: relay.sink,
    decide: relay.decide,
    // Passed on by name (2026-11-28: a spread into this argument dropped it, and an approved plan left the session in
    // Plan; the live check on the Studiovfx account caught it).
    ...(relay.onPlanApproved === undefined ? {} : { onPlanApproved: relay.onPlanApproved }),
    costs,
    accountId: account.accountId,
    billed: account.billed,
    cwd: request.root,
  });
  // A Codex account that ran out of usage is marked out until its reset (as a Claude account is by its session):
  // nothing moves its work to another account, and its status says why the next run waits.
  const done =
    request.engine !== 'codex'
      ? relayed
      : relayed.then(async (summary) => {
          if (summary.limit !== undefined)
            await markCodexOut(deps.env, account.accountId, summary.limit.resetsAt).catch(() => undefined);
          return summary;
        });
  return {
    port,
    handle,
    accountId: account.accountId,
    done,
    ...(turn?.steer === undefined ? {} : { steer: turn.steer }),
    ...(turn?.personStop === undefined ? {} : { personStop: turn.personStop }),
    ...(takesLiveMode(port) ? { setMode: (mode: Mode) => port.setMode(handle, mode) } : {}),
  };
}

/**
 * A run stopped before its engine started (the person's Stop while it was being set up): no process, its events only
 * its end, `stopped`; nothing to steer, interrupt or switch.
 */
function stoppedBeforeStart(request: EngineRunRequest): EngineRun {
  const events = new EventChannel<EngineEvent>();
  events.push({ type: 'ended', reason: 'stopped', error: null });
  events.end();
  const handle: EngineHandle = { engine: request.engine, sessionId: request.sessionId, events };
  const port: ExternalEnginePort = {
    engine: request.engine,
    probe: () => Promise.resolve(null),
    start: () => Promise.reject(new Error('the run was stopped')),
    send: () => Promise.reject(new Error('the run was stopped')),
    answer: () => Promise.resolve(),
    stop: () => Promise.resolve(),
  };
  return {
    port,
    handle,
    accountId: request.account?.accountId ?? '',
    done: Promise.resolve({ engineSessionId: null, state: 'stopped', error: null, reportedCostUsd: null, cards: 0 }),
  };
}

/**
 * One message and the engine's answer to it: the message is sent, the answer's `result` (a `cost` event) ends the turn
 * as done and the engine is stopped (its session is kept in the account's folder, resumed next turn). Stop (the run's
 * signal) ends it `stopped` through the engine's own exit (an answer that comes after the Stop, the interrupted one's
 * `result`, ends nothing: the engine's exit does); a failed send ends it `failed`.
 *
 * Steering (Claude Code only, measured on 2.1.318, 2026-11-29): a message the person sends while it works is written
 * to its stdin at once (`steer`), as its own terminal does with typed input. Claude Code takes it at its next tool
 * boundary, inside the same answer (one `result`), or, sent during its last answer, as a turn of its own right after
 * it (a second `result`); either way it echoes the message where it took it (`--replay-user-messages`; the run's own
 * message is echoed first). The turn holds at a `result` until every message written has been echoed (a pending one is
 * answered next), then ends; each echo is passed on as `replayed` (the relay's `landed`). Codex does the same through its
 * app-server (`turn/steer`, measured on 0.171.0 the same day): the message joins the turn at its next step and comes
 * back as a `userMessage` item (./codex.ts).
 */
async function oneTurn(
  port: ExternalEnginePort,
  handle: EngineHandle,
  message: string,
  images: readonly StreamImage[],
  signal: AbortSignal,
): Promise<{
  readonly port: ExternalEnginePort;
  readonly handle: EngineHandle;
  readonly steer?: (text: string) => Promise<boolean>;
  readonly personStop?: () => boolean;
}> {
  const turn = new EventChannel<EngineEvent>();
  /**
   * Whether the main agent is answering now: not once an answer came while background agents work (the turn holds for
   * them), again once it says or does anything (a steer taken, an agent's report).
   */
  let answering = true;
  /** The person's Stop already spared the background agents once: the next Stop stops everything. */
  let spared = false;
  /** Messages written while it works, and how many of them the engine echoed (each echo after its own message's). */
  let written = 0;
  let landed = 0;
  let echoes = 0;
  const end = (event: Extract<EngineEvent, { type: 'ended' }>): void => {
    if (turn.ended) return;
    turn.push(event);
    turn.end();
    // However the turn ends, its engine goes with it. A failed answer (a usage limit, a sign-out) ends the turn while
    // `claude -p` is still alive, waiting on its input for a next message that never comes, and holding the session
    // (2026-11-28: one sat 23 minutes beside the next turn's run). Stopping one that already exited does nothing.
    void port.stop(handle, { force: false }).catch(() => undefined);
  };
  /**
   * An answer that comes before Claude Code took the run's own message (no echo yet) may answer something it queued
   * itself: on a resume, the notices of background tasks the last run's end stopped, each a result of no model turn,
   * some written only to its transcript so nothing on stdout says what they are (2026-11-29, live, twice). It waits
   * UNTAKEN_GRACE_MS for more: the message's echo and its answer follow at once after the last notice; a local command
   * (`/compact`) says nothing more, and its turn ends when the wait does.
   */
  const untaken: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };
  const holdUntaken = (): void => {
    untaken.timer = setTimeout(() => {
      end({ type: 'ended', reason: 'done', error: null });
    }, UNTAKEN_GRACE_MS);
    untaken.timer.unref();
  };
  void (async () => {
    for await (const event of handle.events) {
      const holding = untaken.timer !== null;
      if (untaken.timer !== null) {
        clearTimeout(untaken.timer);
        untaken.timer = null;
      }
      if (turn.ended) break;
      if (event.type === 'ended') {
        end(event);
        break;
      }
      // A compaction is a notice, not an answer (its `/compact` says it after its result): the wait goes on.
      if (event.type === 'compacted') {
        turn.push(event);
        if (holding) holdUntaken();
        continue;
      }
      if (event.type === 'replayed') {
        // The first echo is the run's own message; each later one is the oldest message written while it worked.
        echoes += 1;
        if (echoes > 1 && landed < written) {
          landed += 1;
          answering = true;
          turn.push(event);
        }
        continue;
      }
      turn.push(event);
      // Stopped: the engine's own end (its exit, `stopped`) ends the turn, never an answer.
      if (signal.aborted) continue;
      if (event.type === 'text.delta' || (event.type === 'tool' && event.by === undefined)) answering = true;
      if (event.type === 'cost' && event.more === true) answering = false;
      // The answer ends the turn; an answer with background agents still out does not (they report back first), nor
      // one with a message the person sent that the engine has not taken yet (it answers that next). An engine that
      // never echoed its own message does not echo at all: nothing can be waited for then.
      const steerPending = landed < written && echoes > 0;
      if (event.type === 'cost' && event.more !== true && !steerPending) {
        if (echoes === 0 && port.engine === 'claude-code') {
          holdUntaken();
          continue;
        }
        end({ type: 'ended', reason: 'done', error: null });
        break;
      }
    }
    end({ type: 'ended', reason: 'failed', error: 'the engine stopped reporting' });
  })();
  try {
    if (images.length > 0 && takesImages(port)) await port.sendWithImages(handle, message, images);
    else await port.send(handle, message);
  } catch (error) {
    // The engine already exited (signed out, say): its own end says why, so it wins; this only ends a silent one.
    const why = error instanceof Error ? error.message : 'the message was not sent';
    setTimeout(() => {
      end({ type: 'ended', reason: 'failed', error: why });
    }, 5_000).unref();
  }
  // The relay answers cards through the handle it is given; the adapter knows the run by its own.
  const relayed: ExternalEnginePort = {
    engine: port.engine,
    probe: (root, signal) => port.probe(root, signal),
    start: (next, signal) => port.start(next, signal),
    send: (_handle, text) => port.send(handle, text),
    answer: (_handle, requestId, decision) => port.answer(handle, requestId, decision),
    stop: (_handle, options) => port.stop(handle, options),
  };
  // Claude Code and Codex echo the messages they take (what the turn holds for); another engine is sent none mid-turn.
  const steer =
    port.engine !== 'claude-code' && port.engine !== 'codex'
      ? undefined
      : async (text: string): Promise<boolean> => {
          if (turn.ended) return false;
          written += 1;
          try {
            await port.send(handle, text);
            return true;
          } catch {
            written -= 1;
            return false;
          }
        };
  /**
   * The person's Stop while the run's background agents work (2026-12-01, a lead chat: Stop pressed three times while
   * its agents worked, 20 to 26 minutes in, each time ending the process and every agent with it; each time the person
   * then only asked how it was going). The first Stop stops the main agent's answer, if one is under way, through Claude
   * Code's own interrupt, and the reply says the agents go on and how to stop them; the next Stop stops everything.
   */
  const personStop = !keepsBackgroundTasks(port)
    ? undefined
    : (): boolean => {
        if (turn.ended || spared) return false;
        let agents: number;
        try {
          agents = port.backgroundAgents(handle);
        } catch {
          return false;
        }
        if (agents === 0) return false;
        spared = true;
        if (answering) void port.interrupt(handle).catch(() => undefined);
        turn.push({ type: 'text.delta', text: `\n\n${backgroundSparedText(agents)}\n\n` });
        return true;
      };
  return {
    port: relayed,
    handle: { engine: handle.engine, sessionId: handle.sessionId, events: turn },
    ...(steer === undefined ? {} : { steer }),
    ...(personStop === undefined ? {} : { personStop }),
  };
}
