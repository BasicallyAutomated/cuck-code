/**
 * Codex as an engine (the Codex harness): the UNMODIFIED `codex` binary's app-server, in the session's folder.
 *
 *   codex app-server -c <the run's settings> …        (JSON-RPC over stdio: ./codex-rpc.ts)
 *     → initialize, initialized
 *     → thread/start { cwd, approvalPolicy, sandbox, approvalsReviewer, model, developerInstructions }
 *       or thread/resume { threadId: <the session's Codex thread>, … }
 *     → turn/start { threadId, input, effort }      a message; one sent while it works is `turn/steer`
 *     ← item/…, turn/completed, and its questions (approvals), answered with `answer`
 *
 * Why the app-server and not `codex exec --json`: `exec` is non-interactive and never asks (its approvals can only be
 * "never"), so a command could not wait for the person's card; it also cannot take a message mid-turn. The app-server
 * is the protocol Codex's own IDE extension drives: approvals are requests that wait for an answer, a turn can be
 * steered and interrupted, a thread is resumed by id from its rollout, and the account's usage windows are reported.
 *
 * Signed in with its account only (./sign-in.ts): a ChatGPT plan through that account's own `CODEX_HOME`, where Codex's
 * own `codex login` put it (credentials kept in a file there, never the OS keyring the host's Codex may use); an OpenAI
 * key through its environment only, read by a model provider this run defines (`env_key`), still in that account's own
 * `CODEX_HOME`. Codex's own sandbox does what the session's mode says (`CODEX_MODES`); its approvals come to the same
 * cards as any engine's, and this app's own tools reach it as one more MCP server (./tools-bridge.ts), each tool asked
 * about unless it only reads or gates itself.
 *
 * Cost: Codex reports tokens, never a price, so each turn's ledger row names the gap (./codex-events.ts).
 */
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  EngineEvent,
  EngineHandle,
  EngineStart,
  ExternalEnginePort,
  Mode,
  PersonDecision,
} from '@cuckcode/agent-runtime';
import { brand } from '../../../brand/brand.config.ts';
import { cliNamesOf } from '../../../brand/derive.ts';
import {
  defaultSpawn,
  ENGINE_RUN_MARKER,
  HOOK_TOKEN_VARIABLE,
  MCP_TOOL_TIMEOUT_MS,
  probeVersion,
  scrubWith,
  type EngineAdapterOptions,
  type ImageMessages,
} from './claude-code.ts';
import type { StreamImage } from './claude-stream.ts';
import { answerFor, CodexEventMapper, type CodexAsk } from './codex-events.ts';
import { CodexRpc } from './codex-rpc.ts';
import { endOnExit, EventChannel, redactorFor, stderrTail, stopChild } from './process.ts';
import { EngineRefused, engineEnv, type EngineSignIn } from './sign-in.ts';
import type { RunToolServer } from './tools-bridge.ts';

/** What Codex's own policy is for each session mode (its approval policy, its sandbox, who reviews its asks). */
export interface CodexMode {
  readonly approvalPolicy: 'untrusted' | 'on-request' | 'never';
  readonly sandbox: 'read-only' | 'workspace-write' | 'danger-full-access';
  readonly approvalsReviewer: 'user' | 'auto_review';
  /** File changes are approved here without a card (Accept edits): only commands ask the person. */
  readonly acceptEdits: boolean;
}

/**
 * The session's mode as Codex's own settings (measured on 0.171.0: `untrusted` asks before any command that is not
 * known to be safe, `on-request` lets the model decide, `never` never asks).
 *
 *  - plan: read-only sandbox, never asks (nothing can change), and told it plans only.
 *  - ask: every command and every file change asks the person.
 *  - acceptEdits: the same, but a file change is approved at once; commands still ask.
 *  - auto: Codex's own "approve for me" (its reviewer judges each ask; one it leaves to a person comes to the card),
 *    in its workspace sandbox (2026-11-28: an outside engine's Auto is its own reviewer).
 *  - bypass: no sandbox, never asks.
 */
export const CODEX_MODES: Readonly<Record<Mode, CodexMode>> = {
  plan: { approvalPolicy: 'never', sandbox: 'read-only', approvalsReviewer: 'user', acceptEdits: false },
  ask: { approvalPolicy: 'untrusted', sandbox: 'workspace-write', approvalsReviewer: 'user', acceptEdits: false },
  acceptEdits: {
    approvalPolicy: 'untrusted',
    sandbox: 'workspace-write',
    approvalsReviewer: 'user',
    acceptEdits: true,
  },
  auto: {
    approvalPolicy: 'on-request',
    sandbox: 'workspace-write',
    approvalsReviewer: 'auto_review',
    acceptEdits: false,
  },
  bypass: { approvalPolicy: 'never', sandbox: 'danger-full-access', approvalsReviewer: 'user', acceptEdits: false },
};

/** What a Plan-mode run is told (Codex's read-only sandbox already refuses every change). */
export const CODEX_PLAN_NOTE =
  'The session is in Plan mode: read and investigate only, change nothing, and end your turn with the plan. The person ' +
  'approves it before anything is done.';

/** The model provider an OpenAI key account's run defines: its key is read from this run's environment only. */
export const CODEX_KEY_PROVIDER = 'cuck-openai';
const OPENAI_API = 'https://api.openai.com/v1';

/** A TOML value for `-c key=value` (Codex parses the value as TOML; a JSON string is a TOML basic string). */
const toml = (value: string | number | boolean): string =>
  typeof value === 'string' ? JSON.stringify(value) : String(value);
/** A name Codex can take as one dotted-path segment (a lent tool's name). */
const SEGMENT = /^[A-Za-z0-9_-]+$/;

/**
 * The run's `-c` settings: nothing of the person's own Codex config decides how a run signs in, updates or talks:
 * credentials in the account's own folder (never a keyring), no update check, no analytics, no prompt history; an OpenAI
 * key's provider; and this app's tools server, each tool asked about unless the run pre-allows it.
 */
export function codexConfigArgs(
  signIn: EngineSignIn,
  mode: Mode,
  tools: RunToolServer | undefined,
  tokenVariable: string,
): string[] {
  const settings: [string, string | number | boolean][] = [
    ['cli_auth_credentials_store', 'file'],
    ['check_for_update_on_startup', false],
    ['analytics.enabled', false],
    ['history.persistence', 'none'],
    // Codex's commands see the core variables only, never the run's key or tokens (its default excludes, kept on).
    ['shell_environment_policy.inherit', 'core'],
  ];
  if (signIn.kind === 'codex-home') settings.push(['forced_login_method', 'chatgpt']);
  if (signIn.kind === 'api-key') {
    const provider = `model_providers.${CODEX_KEY_PROVIDER}`;
    settings.push(
      ['model_provider', CODEX_KEY_PROVIDER],
      [`${provider}.name`, 'OpenAI'],
      [`${provider}.base_url`, signIn.baseUrl ?? OPENAI_API],
      [`${provider}.env_key`, 'OPENAI_API_KEY'],
      [`${provider}.wire_api`, 'responses'],
    );
  }
  if (tools !== undefined) {
    const server = `mcp_servers.${tools.name}`;
    // In Auto only the reads are pre-allowed: Codex's reviewer judges every tool that changes something.
    const preAllowed = new Set(
      (mode === 'auto' ? tools.readOnlyNames : tools.allowedNames).map((name) =>
        name.startsWith(`mcp__${tools.name}__`) ? name.slice(`mcp__${tools.name}__`.length) : name,
      ),
    );
    settings.push(
      [`${server}.url`, tools.url],
      [`${server}.bearer_token_env_var`, tokenVariable],
      [`${server}.startup_timeout_sec`, 30],
      // The gate waits for the person and a lent tool (a test suite) can run long: Codex must not give up first.
      [`${server}.tool_timeout_sec`, Math.floor(MCP_TOOL_TIMEOUT_MS / 1000)],
      [`${server}.default_tools_approval_mode`, mode === 'bypass' ? 'auto' : 'prompt'],
    );
    for (const name of [...preAllowed].sort())
      if (SEGMENT.test(name)) settings.push([`${server}.tools.${name}.approval_mode`, 'auto']);
  }
  return settings.flatMap(([key, value]) => ['-c', `${key}=${toml(value)}`]);
}

interface Run {
  readonly child: ChildProcess;
  readonly rpc: CodexRpc;
  readonly mapper: CodexEventMapper;
  readonly events: EventChannel<EngineEvent>;
  readonly pending: Map<string, CodexAsk>;
  /** Tools the person allowed for the rest of the session. */
  readonly allowed: Set<string>;
  readonly runDir: string;
  readonly effort: string | null;
  readonly model: string | null;
  images: number;
  stopping: boolean;
}

export class CodexEngine implements ExternalEnginePort, ImageMessages {
  readonly engine = 'codex' as const;
  readonly #options: EngineAdapterOptions;
  readonly #runs = new WeakMap<EngineHandle, Run>();

  constructor(options: EngineAdapterOptions) {
    this.#options = options;
  }

  probe(root: string, signal: AbortSignal): Promise<{ readonly version: string } | null> {
    return probeVersion(this.#options, root, signal);
  }

  async start(request: EngineStart, signal: AbortSignal): Promise<EngineHandle> {
    if (request.accountId === null) throw new EngineRefused('no-account');
    const signIn = await this.#options.signIns.signIn(request.accountId, 'codex');
    // Codex runs in its account's own CODEX_HOME whatever signs it in: without one it would read the host's ~/.codex.
    if (signIn.kind === 'claude-config') throw new EngineRefused('wrong-kind');
    if (signIn.kind === 'api-key' && (signIn.vendor !== 'openai-compatible' || signIn.codexFolders === undefined))
      throw new EngineRefused('wrong-kind');
    const scrub = scrubWith(this.#options)(redactorFor(signIn));
    const tools = this.#options.toolServer;
    const mode = CODEX_MODES[request.mode];
    const runDir = await mkdtemp(join(tmpdir(), 'engine-run-'));
    const args = ['app-server', ...codexConfigArgs(signIn, request.mode, tools, HOOK_TOKEN_VARIABLE)];
    const env = engineEnv(this.#options.hostEnv ?? process.env, signIn, {
      [ENGINE_RUN_MARKER]: '1',
      // The tools server's bearer token, read by Codex from the variable `bearer_token_env_var` names (never an argument).
      ...(tools === undefined ? {} : { [HOOK_TOKEN_VARIABLE]: tools.token }),
    });
    const stdio: SpawnOptions['stdio'] = ['pipe', 'pipe', 'pipe'];
    let child: ChildProcess;
    try {
      const confine = this.#options.confine;
      child =
        confine === undefined
          ? (this.#options.spawn ?? defaultSpawn)(this.#options.binary, args, {
              cwd: request.root,
              env,
              stdio,
              windowsHide: true,
            })
          : (
              await confine.spawn(
                this.#options.binary,
                args,
                { cwd: request.root, env, stdio },
                {
                  signIn,
                  readable: [],
                  writable: [runDir],
                  loopback: tools === undefined ? [] : [tools.port],
                  expose: [],
                },
              )
            ).child;
    } catch (error) {
      await rm(runDir, { recursive: true, force: true });
      throw error;
    }
    const events = new EventChannel<EngineEvent>();
    const mapper = new CodexEventMapper(scrub);
    const pending = new Map<string, CodexAsk>();
    const allowed = new Set<string>();
    let run: Run | null = null;
    const push = (event: EngineEvent): void => {
      events.push(event);
      // A turn that failed or stopped ends the run as Claude Code's failed result does; the app-server goes with it.
      if (event.type === 'ended') {
        events.end();
        if (run !== null) void this.#end(run);
      }
    };
    const rpc = new CodexRpc(child, {
      notification: (method, params) => {
        for (const event of mapper.notification(method, params)) push(event);
      },
      request: (asked) => {
        const id = String(asked.id);
        const mapped = mapper.request(asked.method, id, asked.params);
        if (mapped.answer !== undefined) void rpc.respond(asked.id, mapped.answer).catch(() => undefined);
        const ask = mapped.ask;
        if (ask === null) {
          if (mapped.answer === undefined)
            void rpc.refuse(asked.id, `${brand.app.name} does not take ${asked.method}`).catch(() => undefined);
          for (const event of mapped.events) push(event);
          return;
        }
        // Accept edits approves a file change at once; a tool the person allowed for the session is not asked again.
        if ((mode.acceptEdits && ask.kind === 'file-change') || allowed.has(ask.tool)) {
          void rpc.respond(asked.id, answerFor(ask, 'allow_once')).catch(() => undefined);
          return;
        }
        pending.set(id, ask);
        for (const event of mapped.events) push(event);
      },
    });
    const stderr = stderrTail(child);
    endOnExit(child, events, scrub, stderr, () => run?.stopping ?? false);
    child.once('exit', () => {
      // A question still waiting is left unanswered: the process that asked it is gone.
      pending.clear();
      rpc.close();
      void rm(runDir, { recursive: true, force: true });
    });
    try {
      await rpc.call('initialize', {
        clientInfo: { name: cliNamesOf(brand.app).command, title: brand.app.name, version: '1' },
        // Experimental: the approvals' `availableDecisions` and the reviewer setting are experimental fields.
        capabilities: { experimentalApi: true, requestAttestation: false },
      });
      await rpc.notify('initialized');
      const instructions = [this.#options.systemPrompt ?? '', request.mode === 'plan' ? CODEX_PLAN_NOTE : '']
        .filter((part) => part !== '')
        .join('\n\n');
      const threadParams = {
        cwd: request.root,
        approvalPolicy: mode.approvalPolicy,
        sandbox: mode.sandbox,
        approvalsReviewer: mode.approvalsReviewer,
        ...(request.modelId === null ? {} : { model: request.modelId }),
        ...(instructions === '' ? {} : { developerInstructions: instructions }),
      };
      const answer =
        request.resumeId === null
          ? await rpc.call('thread/start', threadParams)
          : await rpc.call('thread/resume', { threadId: request.resumeId, ...threadParams });
      const thread = answer['thread'] as Record<string, unknown> | undefined;
      const threadId = typeof thread?.['id'] === 'string' ? thread['id'] : null;
      if (threadId === null) throw new Error('Codex opened no thread');
      const model = typeof answer['model'] === 'string' ? answer['model'] : null;
      // A start also announces `thread/started`; the mapper takes the first of the two.
      if (mapper.threadId === null) for (const event of mapper.started(threadId, model)) push(event);
    } catch (error) {
      // An app-server that exited says why on its stderr (a bad setting, a missing folder): that is the message.
      const exited = child.exitCode !== null || child.signalCode !== null;
      const said = exited ? stderr().trim().split('\n').slice(-3).join(' ') : '';
      await stopChild(child, true);
      if (error instanceof EngineRefused) throw error;
      throw new Error(scrub(said !== '' ? said : error instanceof Error ? error.message : 'Codex did not start'), {
        cause: error,
      });
    }
    run = {
      child,
      rpc,
      mapper,
      events,
      pending,
      allowed,
      runDir,
      effort: request.effort ?? null,
      model: request.modelId,
      images: 0,
      stopping: false,
    };
    const handle: EngineHandle = { engine: this.engine, sessionId: request.sessionId, events };
    this.#runs.set(handle, run);
    signal.addEventListener('abort', () => void this.stop(handle, { force: true }), { once: true });
    return handle;
  }

  send(handle: EngineHandle, message: string): Promise<void> {
    return this.sendWithImages(handle, message, []);
  }

  /**
   * A message: a new turn when Codex is between turns, else steered into the turn it is working on (`turn/steer`,
   * which it takes at its next step and echoes as a `userMessage`: the run's `replayed`). Pictures go as files of the
   * run's own folder (`localImage`).
   */
  async sendWithImages(handle: EngineHandle, message: string, images: readonly StreamImage[]): Promise<void> {
    const run = this.#run(handle);
    const threadId = run.mapper.threadId;
    if (threadId === null || run.events.ended) throw new Error('the run has ended');
    const input: unknown[] = [{ type: 'text', text: message, text_elements: [] }];
    for (const image of images) {
      run.images += 1;
      const path = join(run.runDir, `image-${String(run.images)}.${image.mediaType.slice('image/'.length)}`);
      await writeFile(path, Buffer.from(image.data, 'base64'), { mode: 0o600 });
      input.push({ type: 'localImage', path });
    }
    const active = run.mapper.activeTurn;
    if (active !== null) {
      await run.rpc.call('turn/steer', { threadId, expectedTurnId: active, input });
      return;
    }
    const answer = await run.rpc.call('turn/start', {
      threadId,
      input,
      ...(run.effort === null ? {} : { effort: run.effort }),
      ...(run.model === null ? {} : { model: run.model }),
    });
    // The turn is Codex's work now, before its `turn/started` arrives: a message sent next is steered into it.
    const turn = answer['turn'] as Record<string, unknown> | undefined;
    if (typeof turn?.['id'] === 'string' && turn['status'] === 'inProgress') run.mapper.activeTurn ??= turn['id'];
  }

  answer(handle: EngineHandle, requestId: string, decision: PersonDecision): Promise<void> {
    const run = this.#run(handle);
    const ask = run.pending.get(requestId);
    if (ask === undefined) return Promise.reject(new Error('no such permission request'));
    run.pending.delete(requestId);
    if (decision === 'allow_session') run.allowed.add(ask.tool);
    const id = /^\d+$/.test(requestId) ? Number(requestId) : requestId;
    return run.rpc.respond(id, answerFor(ask, decision));
  }

  async stop(handle: EngineHandle, options: { readonly force: boolean }): Promise<void> {
    const run = this.#run(handle);
    if (run.stopping && !options.force) return;
    run.stopping = true;
    await this.#end(run, options.force);
  }

  /** Interrupts a turn still at work (so its rollout says so), then ends the app-server. */
  async #end(run: Run, force = false): Promise<void> {
    const threadId = run.mapper.threadId;
    const turnId = run.mapper.activeTurn;
    if (!force && threadId !== null && turnId !== null)
      await run.rpc.call('turn/interrupt', { threadId, turnId }, 5_000).catch(() => undefined);
    run.child.stdin?.end();
    await stopChild(run.child, force);
  }

  #run(handle: EngineHandle): Run {
    const run = this.#runs.get(handle);
    if (run === undefined) throw new Error('not a run of this engine');
    return run;
  }
}
