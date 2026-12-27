/**
 * Claude Code as an engine (A4e.4): the UNMODIFIED `claude` binary, headless, in the session's folder.
 *
 *   claude -p --input-format stream-json --output-format stream-json --verbose --replay-user-messages
 *          --permission-prompt-tool mcp__gate__approve --mcp-config <run file> --strict-mcp-config
 *          --permission-mode <the session's mode> [--model <id>] [--resume <engine session>
 *          [--resume-session-at <entry> --fork-session]]
 *
 * Messages go in as stream-JSON on stdin and come out as events (./claude-stream.ts); its permission prompts come
 * through ./permission-bridge.ts and wait for `answer`; the cost it reports at each turn's end is a `cost` event
 * (the relay records it on the ledger as REPORTED). The run is signed in with its account only (./sign-in.ts): a
 * subscription through its own config folder, never a token this server holds; the person's own Anthropic key through
 * its environment (`ANTHROPIC_API_KEY`, nowhere else), still in that account's own config folder and home.
 */
import { randomUUID } from 'node:crypto';
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  EngineEvent,
  EngineQuestion,
  EngineHandle,
  EngineStart,
  ExternalEnginePort,
  Mode,
  PersonDecision,
} from '@cuckcode/agent-runtime';
import { ClaudeStreamParser, interruptLine, userMessageLine, type StreamImage } from './claude-stream.ts';
import { restoredCostOf } from './claude-restore.ts';
import { PermissionBridge, GATE_TOOL_NAME, type GateAnswer } from './permission-bridge.ts';
import {
  endOnExit,
  EventChannel,
  exitsWithin,
  readLines,
  redactorFor,
  stderrTail,
  stopChild,
  targetOf,
} from './process.ts';
import { brand } from '../../../brand/brand.config.ts';
import { cliNamesOf } from '../../../brand/derive.ts';
import type { SecretRegistry } from '../../core/secrets/index.ts';
import type { EngineConfinement } from './confined.ts';
import type { RunToolServer } from './tools-bridge.ts';
import { keepClaudeTranscripts } from './claude-retention.ts';
import { EngineRefused, engineEnv, type EngineSignInPort } from './sign-in.ts';

/** Claude Code's `--permission-mode` for each session mode (a terminal's run takes the same: ../sessions/terminal). */
export const MODE_FLAG: Readonly<Record<Mode, string>> = {
  plan: 'plan',
  ask: 'default',
  acceptEdits: 'acceptEdits',
  // Claude Code's own auto mode, its classifier (2026-11-28: a Claude Code session's modes are Claude Code's own).
  // A prompt it still sends here goes through the relay's decider: the reviewer, then the person.
  auto: 'auto',
  bypass: 'bypassPermissions',
};

export interface EngineAdapterOptions {
  /** The engine's executable (`claude`, `opencode`, or a path). */
  readonly binary: string;
  readonly signIns: EngineSignInPort;
  /** The host environment the allowlist reads from (default: this process's). */
  readonly hostEnv?: NodeJS.ProcessEnv;
  /** How the engine is started (default: `child_process.spawn`). */
  readonly spawn?: SpawnFn;
  /** Test seam (a verifier's mutant turns redaction off to prove its check fails): never set by the app. */
  readonly redact?: (registry: SecretRegistry) => (text: string) => string;
  /** Start the engine inside this machine's local sandbox (./confined.ts: a peer's engine at Sandbox). */
  readonly confine?: EngineConfinement;
  /** This app's own tools for the run (./tools-bridge.ts), beside the gate in its MCP config; Claude Code only. */
  readonly toolServer?: RunToolServer;
  /**
   * Text added to Claude Code's own system prompt for the run (`--append-system-prompt`): the person's always-present
   * memory block (../sessions/claude-context.ts). Claude Code's own prompt, CLAUDE.md included, stays as it is.
   */
  readonly systemPrompt?: string;
  /**
   * Folders outside the run's working folder it may read (`--add-dir`): a session's attached files, kept outside the
   * project checkout (../sessions/claude-turn.ts).
   */
  readonly addDirs?: readonly string[];
}

/** An engine that takes pictures with a message (Claude Code's image content blocks). */
export interface ImageMessages {
  sendWithImages(handle: EngineHandle, message: string, images: readonly StreamImage[]): Promise<void>;
}

/** Whether `port` takes pictures with a message. */
export const takesImages = (port: ExternalEnginePort): port is ExternalEnginePort & ImageMessages =>
  typeof (port as Partial<ImageMessages>).sendWithImages === 'function';

/**
 * An engine whose own background tasks outlive its main agent's answer (Claude Code's background agents and workflows):
 * the person's Stop can interrupt the answer and leave them working (./run.ts › oneTurn).
 */
export interface BackgroundTasks {
  /** How many of the run's background tasks that are not shell commands run now. */
  backgroundAgents(handle: EngineHandle): number;
  /** Interrupts the main agent's answer under way, as Escape does in Claude Code's terminal; its background tasks go on. */
  interrupt(handle: EngineHandle): Promise<void>;
}

/** Whether `port` keeps background tasks apart from its answer. */
export const keepsBackgroundTasks = (port: ExternalEnginePort): port is ExternalEnginePort & BackgroundTasks =>
  typeof (port as Partial<BackgroundTasks>).interrupt === 'function' &&
  typeof (port as Partial<BackgroundTasks>).backgroundAgents === 'function';

/**
 * Set in every engine run's environment: a project's own Claude Code hooks (`<command> claude setup`) see it and stay
 * silent, since the run already carries the memory block and this app's tools itself.
 */
export const ENGINE_RUN_MARKER = `${cliNamesOf(brand.app).command.toUpperCase().replaceAll('-', '_')}_ENGINE_RUN`;

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
export const defaultSpawn: SpawnFn = (command, args, options) => nodeSpawn(command, [...args], options);

export const scrubWith =
  (options: Pick<EngineAdapterOptions, 'redact'>) =>
  (registry: SecretRegistry): ((text: string) => string) =>
    options.redact?.(registry) ?? ((text: string) => registry.scrub(text));

interface Run {
  readonly child: ChildProcess;
  readonly events: EventChannel<EngineEvent>;
  readonly bridge: PermissionBridge;
  readonly pending: Map<string, { readonly tool: string; readonly resolve: (answer: GateAnswer) => void }>;
  /** Tools the person allowed for the rest of the session. */
  readonly allowed: Set<string>;
  /** Its stream's parser: what background tasks run now. */
  readonly parser: ClaudeStreamParser;
  stopping: boolean;
  /** It leads a process group of its own: a forced stop ends the group, the tools it started with it. */
  readonly group: boolean;
  /** The chat's mode as this run knows it (its start, then each `setMode`). */
  mode: Mode;
  /** The mode it had before it was switched to Plan during the run; null: not known (it started in Plan). */
  prePlan: Mode | null;
  /** A switch that came while a plan card waited: the plan's answer carries it (or, if not approved, it is sent then). */
  deferred: boolean;
}

/**
 * How long a Stop waits for Claude Code to answer its interrupt (the answer and its tools ended, its stdin closed, the
 * process gone) before the run is forced: the person's Stop always wins, within this bound.
 */
export const STOP_GRACE_MS = 2_500;

/** How long Claude Code waits on one MCP tool call (the gate's question to the person, a lent tool): a day. */
export const MCP_TOOL_TIMEOUT_MS = 24 * 60 * 60 * 1000;

/** The variable the run's hooks read their bearer token from (`allowedEnvVars`: Claude Code interpolates only it). */
export const HOOK_TOKEN_VARIABLE = `${cliNamesOf(brand.app).command.toUpperCase().replaceAll('-', '_')}_HOOK_TOKEN`;

/** How long Claude Code waits on one delivery hook before it goes on without it (seconds). */
const HOOK_TIMEOUT_S = 10;

/**
 * The run's own hooks (./tools-bridge.ts › hooks): an HTTP hook after every tool call and when a message is taken, to
 * the run's tools bridge, its token from the run's environment. Claude Code adds each answer's `additionalContext` to
 * its context; nothing of it is written to stdin as the person's message.
 */
export function deliveryHooks(url: string): Record<string, unknown> {
  const hook = {
    type: 'http',
    url,
    headers: { Authorization: `Bearer \${${HOOK_TOKEN_VARIABLE}}` },
    allowedEnvVars: [HOOK_TOKEN_VARIABLE],
    timeout: HOOK_TIMEOUT_S,
  };
  return { PostToolUse: [{ matcher: '*', hooks: [hook] }], UserPromptSubmit: [{ hooks: [hook] }] };
}

/** `--settings` for the run: Ultracode when it is on, the delivery hooks when the run has them; none: no flag. */
export function runSettingsArgs(ultracode: boolean, hookUrl: string | null): string[] {
  const settings = {
    ...(ultracode ? { ultracode: true } : {}),
    ...(hookUrl === null ? {} : { hooks: deliveryHooks(hookUrl) }),
  };
  return Object.keys(settings).length === 0 ? [] : ['--settings', JSON.stringify(settings)];
}

export class ClaudeCodeEngine implements ExternalEnginePort {
  readonly engine = 'claude-code' as const;
  readonly #options: EngineAdapterOptions;
  readonly #runs = new WeakMap<EngineHandle, Run>();

  constructor(options: EngineAdapterOptions) {
    this.#options = options;
  }

  probe(root: string, signal: AbortSignal): Promise<{ readonly version: string } | null> {
    return probeVersion(this.#options, root, signal);
  }

  async start(request: EngineStart, signal: AbortSignal): Promise<EngineHandle> {
    // Strict (A4e.5): a run without its account is refused here as well as where the account is resolved.
    if (request.accountId === null) throw new EngineRefused('no-account');
    const signIn = await this.#options.signIns.signIn(request.accountId, 'claude-code');
    // On a key, Claude Code still runs in the account's own folder: without one it would read the host's sign-in.
    if (signIn.kind === 'api-key' && (signIn.vendor !== 'anthropic' || signIn.claudeFolders === undefined))
      throw new EngineRefused('wrong-kind');
    const scrub = scrubWith(this.#options)(redactorFor(signIn));
    const events = new EventChannel<EngineEvent>();
    const pending: Run['pending'] = new Map();
    const allowed = new Set<string>();
    const bridge = await PermissionBridge.open(
      (ask) =>
        new Promise<GateAnswer>((resolve) => {
          // Claude Code asks the person questions: they become question cards and its turn ends, the answers being the
          // person's next message (a permission card cannot carry answers). 2026-11-28: full Claude Code support.
          if (ask.tool === QUESTION_TOOL) {
            events.push({ type: 'question', requestId: ask.requestId, questions: questionsOf(ask.input, scrub) });
            resolve({ allow: false, message: QUESTION_SHOWN });
            return;
          }
          // A plan is approved each time it is offered, never by an earlier "allow for this session".
          if (allowed.has(ask.tool) && ask.tool !== PLAN_TOOL) {
            resolve({ allow: true });
            return;
          }
          pending.set(ask.requestId, { tool: ask.tool, resolve });
          const plan = ask.tool === PLAN_TOOL ? planOf(ask.input, scrub) : null;
          events.push({
            type: 'permission',
            requestId: ask.requestId,
            tool: ask.tool,
            target: plan === null ? scrub(targetOf(ask.input)) : planHeadline(plan),
            ...(plan === null ? {} : { plan }),
          });
        }),
    );
    // The run's MCP config carries the bridge's token: a 0700 folder of the run's own, removed when it ends.
    const runDir = await mkdtemp(join(tmpdir(), 'engine-run-'));
    const configFile = join(runDir, 'mcp.json');
    await writeFile(configFile, mcpConfigWith(bridge, this.#options.toolServer), { mode: 0o600 });
    const tools = this.#options.toolServer;
    const args = [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      // A subagent's words and reasoning come back too (labelled by the parser), so its progress shows while it runs.
      '--forward-subagent-text',
      // Each of the person's messages is echoed where Claude Code takes it: a message sent while it works (steering)
      // is known to have landed, and the turn holds until it has (./run.ts › oneTurn).
      '--replay-user-messages',
      '--permission-prompt-tool',
      GATE_TOOL_NAME,
      '--mcp-config',
      configFile,
      '--strict-mcp-config',
      '--permission-mode',
      MODE_FLAG[request.mode],
      ...(request.modelId === null ? [] : ['--model', request.modelId]),
      // The person's effort for this message; none: Claude Code's own default (2026-11-28).
      ...(request.effort === undefined || request.effort === null ? [] : ['--effort', request.effort]),
      // Ultracode, the session's switch: Claude Code's own setting, passed per run (code.claude.com workflows); and
      // the hooks through which what arrives for the session between steps reaches the run as context (./tools-bridge.ts).
      ...runSettingsArgs(request.ultracode === true, tools?.hookUrl ?? null),
      ...(request.resumeId === null ? [] : ['--resume', request.resumeId]),
      // A rewound conversation: kept through one entry of its transcript, as a new session (the old file stays as the
      // record). Hidden flags of 2.1.318 and later: the caller checks the version first (../sessions/claude-rewind.ts).
      ...(request.resumeId === null || request.resumeAt === undefined
        ? []
        : ['--resume-session-at', request.resumeAt, '--fork-session']),
      // This app's tools that only read, or that gate themselves, are asked about by nobody here; the others come to
      // the gate like any action. In Auto only the reads are: Claude Code's classifier judges every tool that changes
      // something, this app's own included, and the tool's own gate takes its verdict (../sessions/engine-run-tools.ts).
      ...(() => {
        const names = tools === undefined ? [] : request.mode === 'auto' ? tools.readOnlyNames : tools.allowedNames;
        return names.length === 0 ? [] : ['--allowedTools', names.join(',')];
      })(),
      ...(this.#options.systemPrompt === undefined || this.#options.systemPrompt === ''
        ? []
        : ['--append-system-prompt', this.#options.systemPrompt]),
      ...(this.#options.addDirs ?? []).flatMap((dir) => ['--add-dir', dir]),
    ];
    // The pinned binary stays the one that runs: Claude Code's own updater never replaces it from the account's home.
    const env = engineEnv(this.#options.hostEnv ?? process.env, signIn, {
      DISABLE_AUTOUPDATER: '1',
      [ENGINE_RUN_MARKER]: '1',
      // The gate waits for the person, and this app's lent tools (run_tests, a build) can run long: Claude Code's own
      // MCP timeout must not give up first. It did (2026-11-26): every approval card ended in "The operation timed
      // out." while the card still waited, and the model concluded node itself hung.
      MCP_TOOL_TIMEOUT: String(MCP_TOOL_TIMEOUT_MS),
      // Claude Code also gives up on a tool call that sends nothing for 5 minutes (2026-11-28, Studiovfx check: a card
      // the person answered after 6 minutes ended "sent no response or progress for 300s; aborting", and Claude Code
      // wrote the file another way). The run's servers carry their own `timeout` (mcpConfigWith); this is the backstop.
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: String(MCP_TOOL_TIMEOUT_MS),
      // The hooks' bearer token, interpolated into their header by Claude Code (never on the command line).
      ...(tools?.hookUrl === undefined || tools.hookUrl === null ? {} : { [HOOK_TOKEN_VARIABLE]: tools.token }),
    });
    // Claude Code deletes conversations it thinks are old when it starts: its account folder keeps them first
    // (./claude-retention.ts; 2026-12-15, Sample-app).
    const configDir = env['CLAUDE_CONFIG_DIR'];
    if (configDir !== undefined) await keepClaudeTranscripts(configDir);
    // The session total Claude Code restores when it resumes (./claude-restore.ts), read before it starts and from the
    // folder it reads: each result's cumulative total then counts from it, not from 0 (2026-11-30: the restored total
    // stood on the ledger as one turn's cost).
    const restored =
      request.resumeId === null
        ? 0
        : await restoredCostOf(
            env['CLAUDE_CONFIG_DIR'] ?? join(env['HOME'] ?? homedir(), '.claude'),
            request.root,
            request.resumeId,
          ).catch(() => null);
    const stdio: SpawnOptions['stdio'] = ['pipe', 'pipe', 'pipe'];
    const confine = this.#options.confine;
    // A process group of its own (POSIX): a forced Stop ends Claude Code and every tool process it started, never
    // leaving a shell command running on after it (2026-12-08). The sandbox's launcher keeps its own.
    const group = confine === undefined && process.platform !== 'win32';
    let child: ChildProcess;
    try {
      child =
        confine === undefined
          ? (this.#options.spawn ?? defaultSpawn)(this.#options.binary, args, {
              cwd: request.root,
              env,
              stdio,
              windowsHide: true,
              ...(group ? { detached: true } : {}),
            })
          : (
              await confine.spawn(
                this.#options.binary,
                args,
                { cwd: request.root, env, stdio },
                // The run's MCP config is read inside; its bridge is the one port of this machine it reaches.
                {
                  signIn,
                  readable: [runDir],
                  writable: [],
                  loopback: tools === undefined ? [bridge.port] : [bridge.port, tools.port],
                  expose: [],
                },
              )
            ).child;
    } catch (error) {
      await bridge.close();
      await rm(runDir, { recursive: true, force: true });
      throw error;
    }
    const parser = new ClaudeStreamParser(scrub, restored);
    const run: Run = {
      child,
      events,
      bridge,
      pending,
      allowed,
      parser,
      stopping: false,
      group,
      mode: request.mode,
      prePlan: null,
      deferred: false,
    };
    if (child.stdout !== null)
      readLines(child.stdout, (line) => {
        parser.parse(line).forEach((event) => {
          events.push(event);
        });
      });
    endOnExit(child, events, scrub, stderrTail(child), () => run.stopping);
    child.once('exit', () => {
      for (const waiting of pending.values())
        waiting.resolve({
          allow: false,
          message: 'The run ended before the person answered; it was not approved and did not run. (awaiting_approval)',
        });
      pending.clear();
      void bridge.close();
      void rm(runDir, { recursive: true, force: true });
    });
    child.stdin?.on('error', () => undefined); // a closed pipe ends the run through `exit`, not a throw
    const handle: EngineHandle = { engine: this.engine, sessionId: request.sessionId, events };
    this.#runs.set(handle, run);
    // Stop (the run's signal): interrupted first, forced within the bound (`halt`). A signal that aborted while the run
    // was being started has nothing under way: the process ends at once (an abort listener added now would never fire).
    if (signal.aborted) void this.stop(handle, { force: true });
    else signal.addEventListener('abort', () => void this.#halt(run), { once: true });
    return handle;
  }

  send(handle: EngineHandle, message: string): Promise<void> {
    return this.sendWithImages(handle, message, []);
  }

  sendWithImages(handle: EngineHandle, message: string, images: readonly StreamImage[]): Promise<void> {
    const run = this.#run(handle);
    return new Promise((resolve, reject) => {
      const stdin = run.child.stdin;
      if (stdin === null || stdin.destroyed) {
        reject(new Error('the run has ended'));
        return;
      }
      stdin.write(userMessageLine(message, images), (error) => {
        if (error === null || error === undefined) resolve();
        else reject(error);
      });
    });
  }

  backgroundAgents(handle: EngineHandle): number {
    return this.#run(handle).parser.backgroundAgents();
  }

  /**
   * Claude Code's own interrupt (the `interrupt` control request its SDK sends on stdin): the answer under way stops at
   * once, as Escape stops it in its terminal, and its background agents keep working. Sent with nothing under way, it
   * stops nothing.
   */
  interrupt(handle: EngineHandle): Promise<void> {
    const run = this.#run(handle);
    return new Promise((resolve, reject) => {
      const stdin = run.child.stdin;
      if (stdin === null || stdin.destroyed) {
        reject(new Error('the run has ended'));
        return;
      }
      run.parser.interrupted();
      stdin.write(interruptLine(randomUUID()), (error) => {
        if (error === null || error === undefined) resolve();
        else reject(error);
      });
    });
  }

  answer(handle: EngineHandle, requestId: string, decision: PersonDecision): Promise<void> {
    const run = this.#run(handle);
    const waiting = run.pending.get(requestId);
    if (waiting === undefined) return Promise.reject(new Error('no such permission request'));
    run.pending.delete(requestId);
    // "Allow for this session": the tool's next prompt is answered without asking again.
    if (decision === 'allow_session') run.allowed.add(waiting.tool);
    // An approved plan sets the mode Claude Code goes on in (`planExitMode`): without it, a run started in Plan fell to
    // Claude Code's `default` and asked about every action, whatever the chat's mode (2026-12-01, a chat in Auto).
    if (waiting.tool === PLAN_TOOL && decision !== 'deny') {
      const exit = planExitMode(run.mode, run.prePlan);
      run.mode = exit;
      run.prePlan = null;
      run.deferred = false;
      waiting.resolve({ allow: true, mode: MODE_FLAG[exit] });
      return Promise.resolve();
    }
    waiting.resolve(
      decision !== 'deny'
        ? { allow: true }
        : waiting.tool === PLAN_TOOL
          ? { allow: false, message: PLAN_NOT_APPROVED }
          : {
              allow: false,
              message: 'The person declined this command; do not retry it unchanged. (declined_by_person)',
            },
    );
    // The chat's mode changed while its plan card waited, and the plan was not approved: the switch is sent now.
    if (waiting.tool === PLAN_TOOL && run.deferred) {
      run.deferred = false;
      return writeLine(run.child, permissionModeLine(randomUUID(), MODE_FLAG[run.mode]));
    }
    return Promise.resolve();
  }

  /**
   * The chat's mode changed while the run works (the mode switcher): Claude Code switches at once through its own
   * `set_permission_mode` control request (the one its SDK's `setPermissionMode()` writes on stdin), instead of at the
   * next reply. The same mode again sends nothing. While a plan card waits, the switch waits for its answer (a switch
   * now would take Claude Code out of plan mode under the card).
   */
  setMode(handle: EngineHandle, mode: Mode): Promise<void> {
    const run = this.#run(handle);
    if (mode === run.mode) return Promise.resolve();
    if (mode === 'plan') run.prePlan = run.mode;
    run.mode = mode;
    if ([...run.pending.values()].some((waiting) => waiting.tool === PLAN_TOOL)) {
      run.deferred = true;
      return Promise.resolve();
    }
    return writeLine(run.child, permissionModeLine(randomUUID(), MODE_FLAG[mode]));
  }

  async stop(handle: EngineHandle, options: { readonly force: boolean }): Promise<void> {
    const run = this.#run(handle);
    run.stopping = true;
    run.child.stdin?.end();
    await stopChild(run.child, options.force, undefined, run.group);
  }

  /**
   * The run's signal aborted (the person's Stop, the supervisor): Claude Code's own interrupt goes first, as Escape in
   * its terminal (the answer under way ends, its tool calls and their processes with it), and its stdin closes, so it
   * exits once that is done. Not gone within `STOP_GRACE_MS` (it ignored the interrupt, a tool hangs, it had not read
   * its stdin yet): forced, its whole process group. Either way the run ends `stopped`.
   */
  async #halt(run: Run): Promise<void> {
    if (run.stopping) return;
    run.stopping = true;
    const stdin = run.child.stdin;
    if (stdin?.writable === true) {
      run.parser.interrupted();
      stdin.write(interruptLine(randomUUID()));
      stdin.end();
    }
    if (await exitsWithin(run.child, STOP_GRACE_MS)) return;
    await stopChild(run.child, true, undefined, run.group);
  }

  #run(handle: EngineHandle): Run {
    const run = this.#runs.get(handle);
    if (run === undefined) throw new Error('not a run of this engine');
    return run;
  }
}

/** Claude Code's tool that asks the person questions, and the one that asks to leave plan mode with a plan. */
export const QUESTION_TOOL = 'AskUserQuestion';
export const PLAN_TOOL = 'ExitPlanMode';

/**
 * The mode an approved plan leaves Plan for when the chat itself is in Plan and the mode it had before is not known:
 * Ask, Claude Code's `default` (where its own plan exit falls back to as well).
 */
export const PLAN_EXIT_FALLBACK: Mode = 'ask';

/**
 * The mode Claude Code goes on in once the person approves its plan: the chat's mode when that is not Plan (Claude Code
 * planned on its own, or the chat was switched meanwhile); else the mode the chat had before it was put in Plan, when
 * known; else `PLAN_EXIT_FALLBACK`. The session takes the same mode (../sessions/claude-live-mode.ts).
 */
export const planExitMode = (mode: Mode, prePlan: Mode | null): Mode =>
  mode !== 'plan' ? mode : prePlan !== null && prePlan !== 'plan' ? prePlan : PLAN_EXIT_FALLBACK;

/**
 * One line of stdin: Claude Code's `set_permission_mode` control request (what its SDK's `setPermissionMode()` writes;
 * the CLI answers with a `control_response`, skipped by the parser). `mode`: Claude Code's own name (`MODE_FLAG`).
 */
export function permissionModeLine(requestId: string, mode: string): string {
  return `${JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'set_permission_mode', mode } })}\n`;
}

function writeLine(child: ChildProcess, line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stdin = child.stdin;
    if (stdin === null || stdin.destroyed) {
      reject(new Error('the run has ended'));
      return;
    }
    stdin.write(line, (error) => {
      if (error === null || error === undefined) resolve();
      else reject(error);
    });
  });
}

/** An engine whose running process takes a mode change at once (Claude Code's `set_permission_mode`). */
export interface LiveMode {
  setMode(handle: EngineHandle, mode: Mode): Promise<void>;
}

/** Whether `port` takes a mode change while it runs. */
export const takesLiveMode = (port: ExternalEnginePort): port is ExternalEnginePort & LiveMode =>
  typeof (port as Partial<LiveMode>).setMode === 'function';

/** What Claude Code is told when its questions became cards: end the turn and wait for the answers. */
export const QUESTION_SHOWN =
  'The person sees your questions as answer cards in the chat. Do not ask again and do not guess the answers: end your ' +
  'turn now with one short line saying you are waiting for their answers. Their answers arrive as their next ' +
  'message. (questions_shown)';

/** What Claude Code is told when the person did not approve its plan: stay in plan mode and wait for their words. */
export const PLAN_NOT_APPROVED =
  'The person did not approve the plan yet. Stay in plan mode and end your turn now with one short line; they will ' +
  'say what to change in their next message. (plan_not_approved)';

const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 6;
const MAX_PLAN_CHARS = 40_000;

const textOf = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

/** `AskUserQuestion`'s questions, scrubbed and bounded (four questions, six choices each). */
export function questionsOf(input: unknown, scrub: (text: string) => string): EngineQuestion[] {
  const list = (input as { readonly questions?: unknown } | null)?.questions;
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_QUESTIONS).flatMap((item: unknown): EngineQuestion[] => {
    if (typeof item !== 'object' || item === null) return [];
    const q = item as Record<string, unknown>;
    const question = scrub(textOf(q['question'], 2_000)).trim();
    if (question === '') return [];
    const options = (Array.isArray(q['options']) ? q['options'] : [])
      .slice(0, MAX_OPTIONS)
      .flatMap((option: unknown) => {
        if (typeof option !== 'object' || option === null) return [];
        const o = option as Record<string, unknown>;
        const label = scrub(textOf(o['label'], 200)).trim();
        const description = scrub(textOf(o['description'], 500)).trim();
        return label === '' ? [] : [{ label, description: description === '' ? null : description }];
      });
    return [{ question, header: scrub(textOf(q['header'], 40)).trim(), options, multiple: q['multiSelect'] === true }];
  });
}

/** `ExitPlanMode`'s plan (Markdown), scrubbed and bounded; null when it sent none. */
export function planOf(input: unknown, scrub: (text: string) => string): string | null {
  const plan = scrub(textOf((input as { readonly plan?: unknown } | null)?.plan, MAX_PLAN_CHARS)).trim();
  return plan === '' ? null : plan;
}

/** A plan card's one line: the plan's first line, its Markdown marks dropped. */
export const planHeadline = (plan: string | null): string =>
  (plan ?? '')
    .split('\n')
    .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
    .find((line) => line !== '')
    ?.slice(0, 120) ?? '';

/** The run's `--mcp-config`: the gate first (its one server is what `--permission-prompt-tool` names), then the tools. */
export function mcpConfigWith(bridge: Pick<PermissionBridge, 'mcpConfig'>, tools: RunToolServer | undefined): string {
  const config = JSON.parse(bridge.mcpConfig()) as { mcpServers: Record<string, Record<string, unknown>> };
  // Each server waits as long as the person may (a card) or a lent tool may run (a test suite): Claude Code's per-server
  // `timeout` (ms) lifts its 5-minute silence limit for exactly these servers.
  for (const server of Object.values(config.mcpServers)) server['timeout'] = MCP_TOOL_TIMEOUT_MS;
  if (tools !== undefined)
    config.mcpServers[tools.name] = {
      type: 'http',
      url: tools.url,
      headers: { Authorization: `Bearer ${tools.token}` },
      timeout: MCP_TOOL_TIMEOUT_MS,
    };
  return JSON.stringify(config);
}

/** `<binary> --version` in `root`, with nothing of the host's credentials: `2.1.3 (Claude Code)` → `2.1.3`. */
export async function probeVersion(
  options: Pick<EngineAdapterOptions, 'binary' | 'hostEnv' | 'spawn' | 'confine'>,
  root: string,
  signal: AbortSignal,
): Promise<{ readonly version: string } | null> {
  const env: Record<string, string> = {};
  const host = options.hostEnv ?? process.env;
  for (const name of ['PATH', 'LANG', 'TMPDIR', 'SystemRoot', 'PATHEXT']) {
    const value = host[name];
    if (value !== undefined) env[name] = value;
  }
  const stdio: SpawnOptions['stdio'] = ['ignore', 'pipe', 'ignore'];
  let child: ChildProcess;
  try {
    child =
      options.confine === undefined
        ? (options.spawn ?? defaultSpawn)(options.binary, ['--version'], {
            cwd: root,
            env,
            stdio,
            signal,
            timeout: 15_000,
            windowsHide: true,
          })
        : // Probed where it would run: the binary must be reachable inside the sandbox.
          (
            await options.confine.spawn(
              options.binary,
              ['--version'],
              { cwd: root, env, stdio, signal, timeout: 15_000 },
              { signIn: null, readable: [], writable: [], loopback: [], expose: [] },
            )
          ).child;
  } catch {
    return null;
  }
  return new Promise((resolve) => {
    let out = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => (out += chunk));
    child.on('error', () => {
      resolve(null);
    });
    child.on('exit', (code) => {
      const version = /\d+\.\d+\.\d+[\w.+-]*/.exec(out)?.[0];
      resolve(code === 0 && version !== undefined ? { version } : null);
    });
  });
}
