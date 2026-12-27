/**
 * OpenCode as an engine (A4e.9): `opencode serve` in the session's folder, driven over its local HTTP API.
 *
 *  - Start: `opencode serve --hostname 127.0.0.1 --port 0`; the address it prints is read from its output. The server
 *    is private to the run: HTTP basic auth with a password only this run knows (`OPENCODE_SERVER_PASSWORD`).
 *  - Sign-in: API-key accounts only. A Claude subscription is refused (`wrong-kind`): Anthropic allows a subscription
 *    only through the unmodified `claude` binary (docs/w0/A0.7). The run gets its own config, data, cache and state
 *    folders, so it never reads the host's saved OpenCode sign-ins.
 *  - Permissions: the session's mode becomes OpenCode's `permission` settings (edit / bash / webfetch: ask, allow or
 *    deny); every `ask` arrives as an event and waits for `answer`.
 *  - Cost: each completed assistant message reports its cost and tokens; the relay records them as REPORTED.
 */
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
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
import {
  defaultSpawn,
  MCP_TOOL_TIMEOUT_MS,
  probeVersion,
  scrubWith,
  type EngineAdapterOptions,
} from './claude-code.ts';
import { OpenCodeEventMapper, SseReader } from './opencode-events.ts';
import { endOnExit, EventChannel, readLines, redactorFor, stderrTail, stopChild } from './process.ts';
import { EngineRefused, engineEnv } from './sign-in.ts';
import type { RunToolServer } from './tools-bridge.ts';

type Rule = 'ask' | 'allow' | 'deny';
const PERMISSIONS: Readonly<Record<Mode, { readonly edit: Rule; readonly bash: Rule; readonly webfetch: Rule }>> = {
  plan: { edit: 'deny', bash: 'deny', webfetch: 'ask' },
  ask: { edit: 'ask', bash: 'ask', webfetch: 'ask' },
  acceptEdits: { edit: 'allow', bash: 'ask', webfetch: 'ask' },
  auto: { edit: 'ask', bash: 'ask', webfetch: 'ask' },
  bypass: { edit: 'allow', bash: 'allow', webfetch: 'allow' },
};

/**
 * The run's settings as OpenCode reads them (`OPENCODE_CONFIG_CONTENT`): the mode's permissions, and this app's own
 * tools as one remote MCP server (OpenCode names its tools `<server>_<tool>`). Every tool of that server asks first
 * (`app_*`) except the ones nobody asks about (a read, or one that gates itself, `report_issue` among them: an Auto
 * run pre-allows the reads only), listed after it so they win. In Plan the tools server itself refuses a change.
 */
export function openCodeConfig(
  mode: Mode,
  tools: RunToolServer | undefined,
  providerConfig: unknown,
): Record<string, unknown> {
  const permission: Record<string, Rule> = { ...PERMISSIONS[mode] };
  if (tools !== undefined) {
    const prefix = `mcp__${tools.name}__`;
    permission[`${tools.name}_*`] = 'ask';
    for (const name of mode === 'auto' ? tools.readOnlyNames : tools.allowedNames)
      permission[`${tools.name}_${name.startsWith(prefix) ? name.slice(prefix.length) : name}`] = 'allow';
  }
  return {
    permission,
    autoupdate: false,
    share: 'disabled',
    ...(tools === undefined
      ? {}
      : {
          mcp: {
            [tools.name]: {
              type: 'remote',
              url: tools.url,
              headers: { Authorization: `Bearer ${tools.token}` },
              enabled: true,
              timeout: MCP_TOOL_TIMEOUT_MS,
            },
          },
        }),
    ...(providerConfig === undefined ? {} : { provider: providerConfig }),
  };
}

const REPLY: Readonly<Record<PersonDecision, string>> = { allow_once: 'once', allow_session: 'always', deny: 'reject' };
const LISTENING = /https?:\/\/127\.0\.0\.1:(\d+)/;
const START_TIMEOUT_MS = 30_000;
/** Its port inside a sandbox (the namespace's loopback is its own, so any number is free there). */
const SANDBOXED_PORT = 4096;

interface Run {
  readonly child: ChildProcess;
  readonly base: string;
  readonly auth: string;
  readonly session: string;
  readonly model: { readonly providerID: string; readonly modelID: string } | null;
  readonly events: EventChannel<EngineEvent>;
  readonly feed: AbortController;
  stopping: boolean;
}

export class OpenCodeEngine implements ExternalEnginePort {
  readonly engine = 'opencode' as const;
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
    const signIn = await this.#options.signIns.signIn(request.accountId, 'opencode');
    if (signIn.kind !== 'api-key') throw new EngineRefused('wrong-kind');
    const registry = redactorFor(signIn);
    const password = randomBytes(24).toString('base64url');
    registry.add(password);
    const scrub = scrubWith(this.#options)(registry);
    const runDir = await mkdtemp(join(tmpdir(), 'engine-run-'));
    // Its data, state and cache in the chat's own folder when it has one (its sessions survive the run, so the next
    // turn resumes it; the npm provider it installs stays too); config and home are always the run's own.
    const kept = request.stateDir;
    const dirs = Object.fromEntries(
      ['config', 'data', 'cache', 'state', 'home'].map(
        (name) =>
          [
            name,
            kept !== undefined && name !== 'config' && name !== 'home' ? join(kept, name) : join(runDir, name),
          ] as const,
      ),
    ) as Record<'config' | 'data' | 'cache' | 'state' | 'home', string>;
    await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true, mode: 0o700 })));
    const env = engineEnv(this.#options.hostEnv ?? process.env, signIn, {
      HOME: dirs.home,
      XDG_CONFIG_HOME: dirs.config,
      XDG_DATA_HOME: dirs.data,
      XDG_CACHE_HOME: dirs.cache,
      XDG_STATE_HOME: dirs.state,
      OPENCODE_SERVER_PASSWORD: password,
      OPENCODE_CONFIG_CONTENT: JSON.stringify(
        openCodeConfig(request.mode, this.#options.toolServer, request.providerConfig),
      ),
    });
    const confine = this.#options.confine;
    const stdio: SpawnOptions['stdio'] = ['ignore', 'pipe', 'pipe'];
    let child: ChildProcess;
    let exposed: ReadonlyMap<number, number> | null = null;
    try {
      if (confine === undefined) {
        child = (this.#options.spawn ?? defaultSpawn)(
          this.#options.binary,
          ['serve', '--hostname', '127.0.0.1', '--port', '0'],
          { cwd: request.root, env, stdio, windowsHide: true },
        );
      } else {
        // In a sandbox: its API listens on the namespace's loopback, reached from here through the sandbox's relay.
        const started = await confine.spawn(
          this.#options.binary,
          ['serve', '--hostname', '127.0.0.1', '--port', String(SANDBOXED_PORT)],
          { cwd: request.root, env, stdio },
          {
            signIn,
            readable: [],
            writable: kept === undefined ? [runDir] : [runDir, kept],
            loopback: this.#options.toolServer === undefined ? [] : [this.#options.toolServer.port],
            expose: [SANDBOXED_PORT],
          },
        );
        child = started.child;
        exposed = started.exposed;
      }
    } catch (error) {
      await rm(runDir, { recursive: true, force: true });
      throw error;
    }
    child.once('exit', () => void rm(runDir, { recursive: true, force: true }));
    const events = new EventChannel<EngineEvent>();
    const stderr = stderrTail(child);
    let run: Run | null = null;
    endOnExit(child, events, scrub, stderr, () => run?.stopping ?? false);
    try {
      const inner = await listeningPort(child, signal);
      const port = exposed === null ? inner : (exposed.get(inner) ?? 0);
      if (port === 0) throw new Error('OpenCode listened where the sandbox does not reach');
      const base = `http://127.0.0.1:${String(port)}`;
      const auth = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
      const session =
        request.resumeId ?? str((await call(base, auth, 'POST', '/session', { title: request.sessionId }))['id']) ?? '';
      if (session === '') throw new Error('OpenCode opened no session');
      const [providerID, ...rest] = (request.modelId ?? '').split('/');
      const model =
        request.modelId === null || providerID === undefined || rest.length === 0
          ? null
          : { providerID, modelID: rest.join('/') };
      run = { child, base, auth, session, model, events, feed: new AbortController(), stopping: false };
      events.push({ type: 'started', engineSessionId: session });
      void follow(run, new OpenCodeEventMapper(session, scrub));
    } catch (error) {
      await stopChild(child, true);
      throw error instanceof EngineRefused
        ? error
        : new Error(scrub(error instanceof Error ? error.message : 'start failed'));
    }
    const handle: EngineHandle = { engine: this.engine, sessionId: request.sessionId, events };
    this.#runs.set(handle, run);
    signal.addEventListener('abort', () => void this.stop(handle, { force: true }), { once: true });
    return handle;
  }

  async send(handle: EngineHandle, message: string): Promise<void> {
    const run = this.#run(handle);
    const body = this.#bodyOf(run, message);
    // The reply arrives as events; the request itself answers once the turn is done, so it is not waited on.
    const request = fetch(`${run.base}/session/${encodeURIComponent(run.session)}/message`, {
      method: 'POST',
      headers: { Authorization: run.auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    request.then(
      (res) => res.body?.cancel(),
      () => undefined,
    );
    await Promise.resolve();
  }

  /**
   * Sends a message and resolves when OpenCode has finished the turn it starts (its `POST /session/:id/message`
   * answers then), for a caller that runs one task to its end (the head-to-head benchmark). Events still arrive on
   * the handle as with `send`.
   */
  async prompt(handle: EngineHandle, message: string, signal: AbortSignal): Promise<void> {
    const run = this.#run(handle);
    const body = this.#bodyOf(run, message);
    const res = await fetch(`${run.base}/session/${encodeURIComponent(run.session)}/message`, {
      method: 'POST',
      headers: { Authorization: run.auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    await res.body?.cancel();
    if (!res.ok) throw new Error(`OpenCode answered ${String(res.status)} on message`);
  }

  async answer(handle: EngineHandle, requestId: string, decision: PersonDecision): Promise<void> {
    const run = this.#run(handle);
    await call(
      run.base,
      run.auth,
      'POST',
      `/session/${encodeURIComponent(run.session)}/permissions/${encodeURIComponent(requestId)}`,
      { response: REPLY[decision] },
    );
  }

  async stop(handle: EngineHandle, options: { readonly force: boolean }): Promise<void> {
    const run = this.#run(handle);
    if (run.stopping && !options.force) return;
    run.stopping = true;
    if (!options.force) {
      await call(run.base, run.auth, 'POST', `/session/${encodeURIComponent(run.session)}/abort`, {}).catch(
        () => undefined,
      );
    }
    run.feed.abort();
    await stopChild(run.child, options.force);
  }

  /** A message's body: its words, the model, and what the run is told besides (when to call a lent tool). */
  #bodyOf(run: Run, message: string): Record<string, unknown> {
    const system = this.#options.systemPrompt;
    return {
      parts: [{ type: 'text', text: message }],
      ...(run.model === null ? {} : { model: run.model }),
      ...(system === undefined || system === '' ? {} : { system }),
    };
  }

  #run(handle: EngineHandle): Run {
    const run = this.#runs.get(handle);
    if (run === undefined) throw new Error('not a run of this engine');
    return run;
  }
}

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

async function call(
  base: string,
  auth: string,
  method: string,
  path: string,
  body: unknown,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    // The engine's own API answers at once (a turn's reply arrives as events): one that hangs is a stuck engine.
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`OpenCode answered ${String(res.status)} on ${path.split('/')[1] ?? path}`);
  const text = await res.text();
  if (text === '') return {};
  const parsed: unknown = JSON.parse(text);
  return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
}

/** Waits for the address `opencode serve` prints. */
function listeningPort(child: ChildProcess, signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('OpenCode did not start listening'));
    }, START_TIMEOUT_MS);
    const done = (error: Error | null, port = 0): void => {
      clearTimeout(timer);
      if (error === null) resolve(port);
      else reject(error);
    };
    signal.addEventListener(
      'abort',
      () => {
        done(new Error('aborted'));
      },
      { once: true },
    );
    child.once('exit', () => {
      done(new Error('OpenCode exited before it was listening'));
    });
    if (child.stdout !== null) {
      readLines(child.stdout, (line) => {
        const match = LISTENING.exec(line);
        if (match?.[1] !== undefined) done(null, Number(match[1]));
      });
    }
  });
}

/** Reads the run's events (`GET /event`) until the run ends. */
async function follow(run: Run, mapper: OpenCodeEventMapper): Promise<void> {
  try {
    const res = await fetch(`${run.base}/event`, { headers: { Authorization: run.auth }, signal: run.feed.signal });
    if (!res.ok || res.body === null) return;
    const reader = new SseReader();
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      reader.feed(decoder.decode(chunk, { stream: true }), (data) => {
        let event: unknown;
        try {
          event = JSON.parse(data);
        } catch {
          return;
        }
        for (const out of mapper.map(event)) run.events.push(out);
      });
    }
  } catch {
    // The feed ends when the run does; how it ended is the process's exit (./process.ts endOnExit).
  }
}
