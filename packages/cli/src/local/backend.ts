/**
 * Local mode (A2.2; DESIGN § … is its own project › 2: "SQLite, the engine in-process, tool-host on the
 * person's own folder… local mode is that engine without a server around it"): `cuck --server local`. The agent
 * runtime runs IN this process over ./store.ts (SQLite: sessions, turns, the journal, the local ledger) and
 * ./model.ts (one vendor key from the environment, held in memory), behind the same `Backend` the SDK's other
 * transports implement. So the CLI's terminal UI, headless mode, sessions file and resume run unchanged: a session
 * here is client-hosted, its tool calls go to the CLI's own host on this folder (`tool.request`, answered with
 * `submitCodeToolResult`), and that host's confinement, deny list and prompts decide, as with a hub.
 *
 * Only the endpoints the CLI uses are served; anything else answers `not_found`.
 */
import { randomUUID } from 'node:crypto';
import {
  createRuntime,
  ModeRefused,
  ReasoningFold,
  type AgentRuntime,
  type ContextSection,
  type ModelPort,
  type ThinkingSink,
  type ToolHostPort,
} from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import {
  OutsideWriteDeclarations,
  createProjectLayoutToolSet,
  projectLayout,
  type AnyAgentTool,
  type StandardSchemaV1,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import * as z from 'zod';
import type {
  EndpointParams,
  EndpointResult,
  Message,
  MessagePart,
  RequestEndpointId,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import { ApiFailure } from '../../../../src/api/errors.ts';
import type { Backend, CallContext, StreamContext } from '../../../../src/api/worker/backend.ts';
import type { StreamStartParams } from '../../../../src/api/protocol.ts';
import type { DeltaPortMessage } from '../../../../src/workers/markdown/protocol.ts';
import { TOOL_CATEGORIES } from '../../../tool-host/src/protocol/tools.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../../../tool-host/src/protocol/version.ts';
import { messagesOf, partsOfStep, projectOf, replyOf, sessionOf } from './messages.ts';
import type { LocalStore } from './store.ts';
import { cliDefaultSections } from '../instructions.ts';
import { routedFolderGate, type LocalFolderOptions, type LocalSessionFolder } from './project-folder.ts';

export interface LocalBackendOptions {
  readonly store: LocalStore;
  readonly model: ModelPort;
  readonly deltas?: (message: DeltaPortMessage) => void;
  readonly newId?: () => string;
  /** The sessions' opening sections; default: the working policy (A4g.14, ../instructions.ts). */
  readonly sections?: () => Promise<readonly ContextSection[]>;
  /**
   * The project folder (A1.21–A1.23, ./project-folder.ts): every call goes through the gate of the session whose
   * reply runs (`routedFolderGate`) and the sessions get the layout tools. Absent: no gate (the host still confines).
   */
  readonly folders?: LocalFolderOptions;
}

const fail = (code: 'not_found' | 'validation' | 'forbidden', message: string): ApiFailure =>
  new ApiFailure({ code, message, retryable: false, requestId: '' });

type Result = Awaited<ReturnType<ToolHostPort['call']>>;
type Handler = (params: never) => Promise<unknown>;

const jsonSchemaOf = (schema: StandardSchemaV1): Readonly<Record<string, unknown>> => {
  try {
    return z.toJSONSchema(schema as unknown as z.ZodType);
  } catch {
    return { type: 'object' };
  }
};

/** The `project-layout` tools, each call answered from the calling session's own folder (its declared reasons). */
function layoutToolsOf(folderOf: (sessionId: string) => LocalSessionFolder): ToolSet {
  const shape = createProjectLayoutToolSet({
    layout: projectLayout('.app'),
    projectFolder: '/',
    declarations: new OutsideWriteDeclarations({ root: '/' }),
  });
  return {
    folder: shape.folder,
    create: (context) =>
      shape.create(context).map((tool): AnyAgentTool => ({
        ...tool,
        async execute(toolContext, input) {
          const own = folderOf(toolContext.session.id)
            .toolSet.create(context)
            .find((each) => each.name === tool.name);
          return own === undefined
            ? { ok: false, reason: 'gap', message: `no ${tool.name} here` }
            : own.execute(toolContext, input);
        },
      })),
  };
}

/** The person's own machine: everything up to Bypass (the CLI still asks for --allow-bypass). */
const CEILING = { max: 'bypass', reason: 'keys' } as const;

export class LocalBackend implements Backend {
  readonly #store: LocalStore;
  readonly #runtime: AgentRuntime;
  readonly #deltas: (message: DeltaPortMessage) => void;
  readonly #newId: () => string;
  readonly #streams = new Map<string, AbortController>();
  readonly #tools = new Map<string, { readonly sessionId: string; readonly resolve: (result: unknown) => void }>();
  /** The reply running now (the CLI runs one at a time) and the stream its tool calls go out on. */
  #current: { readonly sessionId: string; readonly emit: (event: StreamLifecycleEvent) => void } | null = null;

  constructor(options: LocalBackendOptions) {
    this.#store = options.store;
    this.#deltas = options.deltas ?? (() => undefined);
    this.#newId = options.newId ?? randomUUID;
    const port = this.#toolHost();
    const folders =
      options.folders === undefined
        ? null
        : routedFolderGate(port, () => this.#current?.sessionId ?? null, options.folders);
    this.#runtime = createRuntime(
      {
        model: options.model,
        toolHost: folders ?? port,
        sessions: options.store.sessions(),
        memory: null,
        reviewer: null,
        ledger: null,
        placement: null,
        git: null,
        checkpoints: null,
        clock: { now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
        newId: this.#newId,
      },
      CODE_PROFILE,
      {
        jsonSchemaOf,
        journal: options.store.journal,
        sections: options.sections ?? cliDefaultSections(),
        ...(folders === null ? {} : { extraToolSets: [layoutToolsOf(folders.folderOf)] }),
      },
    );
  }

  /** Every call of the running reply goes to the CLI's host as a `tool.request`, answered by `submitCodeToolResult`. */
  #toolHost(): ToolHostPort {
    const call: ToolHostPort['call'] = async (request, { signal }) => {
      const current = this.#current;
      if (current === null) return { ok: false, error: { code: 'internal', message: 'no reply is running' } };
      // Plan changes nothing, whatever mode the CLI's host is in: a call that would is never sent.
      const category = (TOOL_CATEGORIES as Readonly<Record<string, string>>)[request.tool] ?? 'execute';
      const session = await this.#store.sessions().getSession(current.sessionId);
      if (category !== 'read' && category !== 'session' && session?.mode === 'plan')
        return { ok: false, error: { code: 'permission_denied', message: 'plan mode changes nothing' } };
      const id = this.#newId();
      return await new Promise<Result>((resolve) => {
        const done = (value: unknown): void => {
          signal.removeEventListener('abort', stop);
          this.#tools.delete(id);
          resolve(value as Result);
        };
        const stop = (): void => {
          done({ ok: false, error: { code: 'cancelled', message: 'the turn was stopped' } });
        };
        if (signal.aborted) {
          stop();
          return;
        }
        signal.addEventListener('abort', stop, { once: true });
        this.#tools.set(id, { sessionId: current.sessionId, resolve: done });
        current.emit({
          type: 'tool.request',
          messageId: '',
          call: {
            id,
            tool: request.tool,
            input: request.input as Readonly<Record<string, unknown>>,
            protocol: formatVersion(TOOL_PROTOCOL_VERSION),
          },
        });
      });
    };
    return {
      hello: () => Promise.reject(new Error('the local host answers through the CLI')),
      setMode: () => Promise.resolve(),
      onPermissionRequest: () => () => undefined,
      call,
    };
  }

  readonly #handlers: {
    readonly [K in RequestEndpointId]?: (params: EndpointParams<K>) => Promise<EndpointResult<K>>;
  } = {
    createCodeProject: ({ body }) => Promise.resolve(projectOf(this.#store.createProject(body.name))),
    getCodeProject: ({ path }) => {
      const project = this.#store.getProject(path.projectId);
      return project === null
        ? Promise.reject(fail('not_found', 'no such project'))
        : Promise.resolve(projectOf(project));
    },
    startCodeSession: async ({ path, body }) => {
      if (this.#store.getProject(path.projectId) === null) throw fail('not_found', 'no such project');
      const session = await this.#runtime.createSession({
        projectId: path.projectId,
        title: body.title ?? 'New session',
        mode: body.permissionMode ?? 'ask',
        ceiling: CEILING,
      });
      return sessionOf(session, 0);
    },
    getCodeSession: async ({ path }) => {
      const session = await this.#store.sessions().getSession(path.sessionId);
      if (session === null) throw fail('not_found', 'no such session');
      return sessionOf(session, this.#store.turnsOf(session.id).length * 2);
    },
    updateCodeSession: async ({ path, body }) => {
      const sessions = this.#store.sessions();
      if ((await sessions.getSession(path.sessionId)) === null) throw fail('not_found', 'no such session');
      if (body.permissionMode !== undefined) {
        try {
          await this.#runtime.setMode(path.sessionId, body.permissionMode, CEILING);
        } catch (error) {
          if (error instanceof ModeRefused) throw fail('forbidden', error.message);
          throw error;
        }
      }
      const session =
        body.title === undefined
          ? await sessions.getSession(path.sessionId)
          : await sessions.updateSession(path.sessionId, { title: body.title });
      if (session === null) throw fail('not_found', 'no such session');
      return sessionOf(session, this.#store.turnsOf(session.id).length * 2);
    },
    listCodeSessionMessages: ({ path }) =>
      Promise.resolve({ data: messagesOf(this.#store.turnsOf(path.sessionId)), prevCursor: null, nextCursor: null }),
    submitCodeToolResult: ({ path, body }) => {
      const waiter = this.#tools.get(body.callId);
      if (waiter?.sessionId !== path.sessionId) return Promise.reject(fail('not_found', 'no such tool call'));
      waiter.resolve(body.result);
      return Promise.resolve(null);
    },
    listModels: () => Promise.resolve({ models: [], defaultModelId: '' }),
  };

  request<K extends RequestEndpointId>(
    endpoint: K,
    params: EndpointParams<K>,
    _ctx: CallContext,
  ): Promise<EndpointResult<K>> {
    const handler = this.#handlers[endpoint] as Handler | undefined;
    if (handler === undefined) return Promise.reject(fail('not_found', `local mode does not serve ${endpoint}`));
    return handler(params as never) as Promise<EndpointResult<K>>;
  }

  async startStream(params: StreamStartParams, ctx: StreamContext): Promise<StreamOutcome> {
    if (params.kind !== 'code') throw fail('not_found', 'local mode serves coding sessions only');
    const { sessionId, request } = params;
    if ((await this.#store.sessions().getSession(sessionId)) === null) throw fail('not_found', 'no such session');
    if (this.#current !== null) throw fail('validation', 'a reply is already running');
    const docId = request.assistantClientMessageId;
    const controller = new AbortController();
    this.#streams.set(params.streamId, controller);
    const stop = (): void => {
      controller.abort();
    };
    ctx.signal.addEventListener('abort', stop, { once: true });
    const position = this.#store.turnsOf(sessionId).length * 2 + 2;
    const parts: MessagePart[] = [];
    let seq = 0;
    const head: Message = {
      id: docId,
      conversationId: sessionId,
      role: 'assistant',
      content: '',
      status: 'streaming',
      position,
      createdAt: new Date().toISOString(),
      parts: [],
    };
    const part = (next: MessagePart): void => {
      parts.push(next);
      ctx.onEvent({ type: 'message.part', messageId: docId, index: parts.length - 1, part: next });
    };
    // A model call's reasoning grows one part, sent again at its index (the server's rule: sessions/view.ts).
    const reasoning = new ReasoningFold();
    const thinkingSink: ThinkingSink = {
      add: (next) => {
        part(next);
        return parts.length - 1;
      },
      set: (index, next, announce) => {
        parts[index] = next;
        if (announce) ctx.onEvent({ type: 'message.part', messageId: docId, index, part: next });
      },
    };
    this.#current = {
      sessionId,
      emit: (event) => {
        ctx.onEvent(event.type === 'tool.request' ? { ...event, messageId: docId } : event);
      },
    };
    ctx.onEvent({ type: 'message.created', message: head });
    try {
      const turn = await this.#runtime.runTurn(
        sessionId,
        request.content,
        {
          emit: (event) => {
            if (event.type === 'text.delta') {
              reasoning.close(thinkingSink);
              seq += 1;
              this.#deltas({ type: 'stream.append', docId, seq, delta: event.text });
            } else if (event.type === 'thinking.delta') reasoning.delta(thinkingSink, event.text, event.at);
            else if (event.type === 'part') {
              reasoning.flush(thinkingSink);
              part(event.part as unknown as MessagePart);
            } else if (event.type === 'step') {
              if (event.step.kind === 'model') reasoning.step(thinkingSink, event.step);
              for (const next of partsOfStep(event.step, false)) part(next);
            }
          },
          // The CLI's host asks its user, in the session's mode: nothing asks a second time here.
          askPerson: () => Promise.resolve('allow_once'),
        },
        controller.signal,
      );
      if (turn.status === 'done') reasoning.close(thinkingSink);
      reasoning.flush(thinkingSink);
      const message = replyOf(turn, docId, position, parts);
      if (turn.status === 'done') return { kind: 'completed', message };
      if (turn.status === 'stopped') return { kind: 'stopped', message };
      return { kind: 'error', error: message.error ?? fail('validation', 'the turn failed').body, partial: message };
    } catch (error) {
      const body = {
        code: 'server' as const,
        message: error instanceof Error ? error.message : String(error),
        retryable: false,
        requestId: '',
      };
      return { kind: 'error', error: body, partial: null };
    } finally {
      ctx.signal.removeEventListener('abort', stop);
      this.#streams.delete(params.streamId);
      this.#current = null;
    }
  }

  cancelStream(streamId: string): Promise<null> {
    this.#streams.get(streamId)?.abort();
    return Promise.resolve(null);
  }

  startUpload(): Promise<never> {
    return Promise.reject(fail('not_found', 'local mode takes no uploads'));
  }
  cancelUpload(): Promise<null> {
    return Promise.resolve(null);
  }
  setRealtime(): void {
    // Nothing is pushed in local mode.
  }
  sendRealtime(): void {
    // Terminals and language servers run in the CLI itself.
  }
  preloadMessages(): Promise<null> {
    return Promise.resolve(null);
  }
  simulateIncoming(): Promise<null> {
    return Promise.resolve(null);
  }
  simulatePresence(): Promise<null> {
    return Promise.resolve(null);
  }
  simulateCall(): Promise<null> {
    return Promise.resolve(null);
  }
  simulateConnection(): Promise<null> {
    return Promise.resolve(null);
  }
  requestLog(): readonly [] {
    return [];
  }
  dispose(): void {
    for (const controller of this.#streams.values()) controller.abort();
    this.#store.close();
  }
}
