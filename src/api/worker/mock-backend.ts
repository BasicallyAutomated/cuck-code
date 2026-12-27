/**
 * MockBackend — serves the stub data in src/mocks (and nothing else: it holds no data of its own) the way
 * a real server would: latency, cursor pagination in both directions, in-memory mutations, paced and
 * cancellable streams, simulated uploads and realtime, and the dev/e2e scenario grammar (global states,
 * per-endpoint variants, `slow`, `errorOnce`, `error@pageN`; `loading` never resolves).
 *
 * Composition: each feature's `request` endpoints are served by its mock fragment (`./mock/<feature>.ts`), listed
 * in the fragment table (./mock/fragments.ts, one line per feature). The boot path's fragments (the shell and the
 * chat) are instantiated with the backend; every other one the first time one of its endpoints is called: its
 * module loads (a chunk of its own on the web), its variants join the dataset and its handlers are created. The
 * core here owns what spans features: the reply streams, uploads, the realtime connection and the request log.
 *
 * A pure class (no worker globals): api.worker hosts it behind the RPC server, and
 * createInProcessApiClient runs the same class in jsdom tests.
 *
 * Streams: lifecycle events go to the caller (`onEvent`), token deltas to the delta sink (markdown.worker's
 * port) as stream.open / stream.append / stream.end keyed by the assistant's client id. Regenerate keeps
 * the replaced message's position and sets `replacesMessageId`; it and edit fork a new version (the branch
 * table in ChatStore keeps the others). A reasoning model's reply (REASONING_MODEL_IDS) plays the reasoning
 * script, whose `message.part` events are paced like a few tokens each. A cancel that lands before the reply
 * exists ends the stream with an `error` outcome coded `cancelled` (see StreamHandle.cancel).
 */
import type {
  ApiErrorBody,
  Attachment,
  FeatureApi,
  CursorPage,
  EndpointId,
  EndpointParams,
  EndpointResult,
  Id,
  Message,
  MessagePart,
  PageQuery,
  Presence,
  CallMedia,
  RealtimeAction,
  RequestEndpointId,
  StreamEvent,
  StreamLifecycleEvent,
  StreamOutcome,
  UploadOutcome,
} from '../contract/index.ts';
import { PLAYABLE_MEDIA_TYPES, codeApi } from '../contract/index.ts';
import type { RequestLogEntry, StreamStartParams, UploadStartParams } from '../protocol.ts';
import { ApiFailure } from '../errors.ts';
import { uuidv7 } from '../../lib/uuid.ts';
import { createCoreMockDataset } from '../../mocks/core.ts';
import type { MockDataset } from '../../mocks/index.ts';
import { paginate, type Sequence } from '../../mocks/paginate.ts';
import { resolvePlaceholders, type PlaceholderValues } from '../../mocks/placeholders.ts';
import type { MockScenario } from '../../mocks/scenario.ts';
import { DEFAULT_MODEL_ID, REASONING_MODEL_IDS } from '../../mocks/chat.mock.ts';
import { MOCK_TIMING } from '../../mocks/timing.ts';
import { MOCK_AUDIO_KEEP_BYTES, MOCK_FILE_KEEP_BYTES, MOCK_IMAGE_KEEP_BYTES } from '../../mocks/uploads.mock.ts';
import type { MockStreamVariants } from '../../mocks/types.ts';
import {
  RequestLog,
  logParamsOf,
  type Backend,
  type CallContext,
  type DeltaSink,
  type EventSink,
  type StreamContext,
  type UploadContext,
} from './backend.ts';
import { linkSignals, pendUntilAborted, sleep } from './delay.ts';
import type { FragmentEntry, FragmentTable } from './fragments.ts';
import { mimeEssence } from './mime.ts';
import type { ThreadStore } from './mock-store.ts';
import { ScenarioState, mutationBehavior, queryBehavior, streamPlan, type StreamPlan } from './mock-scenario.ts';
import { ChatStore } from './mock/chat-store.ts';
import type { MockContext, MockServices } from './mock/context.ts';
import { mockFragments, type AnyMockFragment } from './mock/fragments.ts';
import { NotificationInbox } from './mock/inbox.ts';
import { WorkspaceStore } from './mock/workspace-store.ts';
import { MessengerState } from './mock/messenger-state.ts';
import { PeopleTable } from './mock/people.ts';
import { MESSENGER_COLLEAGUES } from '../../mocks/messaging.mock.ts';
import { MOCK_PEOPLE } from '../../mocks/people.mock.ts';
import { MockRealtime } from './mock/realtime.ts';
import { runMockUpload } from './mock/uploads.ts';
import { CallSimulation } from './mock/calls.ts';
import { withSafety } from './mock/moderation.ts';
import type { SpecialReply } from './mock/special-replies.ts';
import { withUsage } from './mock/usage.ts';

/** The uploads kept for their bytes besides audio: an inpaint's mask. */
const KEPT_IMAGE = { mask: 'image/png' } as const;

/** A `message.part` event takes as long as this many tokens (a line of reasoning, a tool call). */
const PART_TOKENS = 12;

/** The endpoint each kind of stream is (the scenario grammar and the request log name it). */
const STREAM_ENDPOINTS = {
  send: 'sendMessage',
  regenerate: 'regenerateMessage',
  edit: 'editMessage',
} as const satisfies Readonly<Record<ChatStreamParams['kind'], EndpointId>>;

/** The chat streams (a coding session's stream is the code workspace's, see `startStream`). */
type ChatStreamParams = Exclude<StreamStartParams, { readonly kind: 'code' }>;

/** Developer-facing messages of programming errors (never served). */
const DIAGNOSTIC = {
  noHandler: 'MockBackend: no handler for ',
  notLent: 'MockBackend: read before the fragment that lends it loaded (MockContext.need): ',
} as const;

type AnyHandler = (params: unknown, ctx: CallContext) => Promise<unknown>;

export interface MockBackendOptions {
  readonly scenario: MockScenario;
  readonly seed: number;
  /** Receives stream deltas (in api.worker: markdown.worker's port). Without one, deltas are dropped. */
  readonly deltaSink?: DeltaSink;
  /** Realtime events, connection status and session changes. Without one, they are dropped. */
  readonly events?: EventSink;
  /** Multiplies every simulated latency (0 = immediate). Default 1. */
  readonly latencyScale?: number;
  /** Delta pacing before `latencyScale`. Default MOCK_TIMING.tokensPerSecond. */
  readonly tokensPerSecond?: number;
  /** Values for `{name}` placeholders in mock text (`appName` from the brand). */
  readonly placeholders?: PlaceholderValues;
  /** Clock for new timestamps and the request log. Default Date.now. */
  readonly now?: () => number;
  /** Server-side ids for new conversations and messages. Default UUIDv7. */
  readonly newId?: () => string;
  /**
   * The organisation the device chose (accounts phase 2e: what the http backend sends as `x-cuck-account`): the
   * organisations fragment answers in it when the sample person belongs to it, as the engine does. Default: none.
   */
  readonly account?: string | null;
}

/** Why a running stream must end before its script does. */
type StopRequest = { readonly kind: 'cancel' } | { readonly kind: 'refuse'; readonly error: ApiErrorBody };

interface ActiveStream {
  readonly conversationId: Id;
  /** Passed the server's checks; only accepted streams hold their conversation. */
  accepted: boolean;
  /** Aborted to interrupt the stream's current wait once `stop` is set. */
  readonly controller: AbortController;
  stop: StopRequest | undefined;
}

/** A running stream's state while its script plays. */
interface StreamRun {
  readonly params: ChatStreamParams;
  readonly active: ActiveStream;
  readonly onEvent: (event: StreamLifecycleEvent) => void;
  readonly thread: ThreadStore;
  readonly docId: string;
  /** Attachments the user message carries (send only). */
  readonly attachments: readonly Attachment[];
  /** Binds a script part to this request (the chat canvas's document); other parts pass through. */
  readonly bindPart: (part: MessagePart) => MessagePart;
  assistant: Message | undefined;
  content: string;
}

export class MockBackend implements Backend {
  readonly #data: MockDataset;
  readonly #scenario: ScenarioState;
  readonly #deltaSink: DeltaSink;
  readonly #scale: number;
  readonly #tokenMs: number;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #lifetime = new AbortController();
  readonly #chat: ChatStore;
  readonly #streams = new Map<string, ActiveStream>();
  readonly #uploads = new Map<string, AbortController>();
  readonly #attachments = new Map<Id, Attachment>();
  readonly #uploadedAudio = new Map<Id, Blob>();
  readonly #uploadedImages = new Map<Id, Blob>();
  readonly #uploadedFiles = new Map<Id, Blob>();
  readonly #presence = new Map<Id, Presence>();
  readonly #log: RequestLog;
  readonly #context: MockContext;
  /** The fragment table, and the handlers of every fragment instantiated so far (core ones from the start). */
  readonly #fragments: FragmentTable<AnyMockFragment> = mockFragments();
  readonly #handlers = new Map<string, AnyHandler>();
  /** Each fragment instantiated (or being instantiated) by this backend. */
  readonly #instantiated = new Map<FragmentEntry<AnyMockFragment>, Promise<void>>();
  /** State the loaded fragments lend (MockServices). */
  readonly #services: Partial<Record<keyof MockServices, unknown>> = {};
  readonly #placeholders: PlaceholderValues;
  readonly #seed: number;
  readonly #realtime: MockRealtime;
  #calls: CallSimulation | undefined;
  /** Fragments listening to client actions (MockRealtimeLink.onAction: viewing, voice mode, calls). */
  readonly #actionListeners = new Set<(action: RealtimeAction) => void>();

  constructor(options: MockBackendOptions) {
    const placeholders = options.placeholders ?? {};
    this.#placeholders = placeholders;
    this.#seed = options.seed;
    // The core's variants; the other fragments add theirs when they load (#instantiate). Typed as the whole dataset:
    // a fragment reads only its own variants, which are there once it runs.
    this.#data = resolvePlaceholders(createCoreMockDataset(options.seed), placeholders) as unknown as MockDataset;
    this.#scenario = new ScenarioState(options.scenario);
    this.#deltaSink =
      options.deltaSink ??
      (() => {
        // No markdown.worker attached: deltas have nowhere to go (completion still carries the content).
      });
    const events =
      options.events ??
      (() => {
        // Nobody listens (tests).
      });
    this.#scale = Math.max(0, options.latencyScale ?? 1);
    this.#tokenMs = 1000 / (options.tokensPerSecond ?? MOCK_TIMING.tokensPerSecond);
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? uuidv7;
    this.#log = new RequestLog(this.#now);
    this.#chat = new ChatStore({ seed: options.seed, data: this.#data, placeholders, scenario: this.#scenario });
    const { listNotifications } = this.#data.endpoints;
    const inbox = new NotificationInbox(
      (this.#scenario.seedsEmpty('listNotifications') ? listNotifications.empty : listNotifications.populated).data,
    );
    const calls = (): CallSimulation => (this.#calls ??= new CallSimulation(this.#context));
    // The realtime link reads MockRealtime lazily (it is created after the handlers).
    const realtime = (): MockRealtime => this.#realtime;
    const lifetime = this.#lifetime.signal;
    const lent = <K extends keyof MockServices>(key: K): MockServices[K] => {
      if (!(key in this.#services)) throw new Error(DIAGNOSTIC.notLent + key);
      return this.#services[key] as MockServices[K];
    };
    this.#context = {
      seed: options.seed,
      account: options.account ?? null,
      data: this.#data,
      placeholders,
      scenario: this.#scenario,
      chat: this.#chat,
      get documents() {
        return lent('documents');
      },
      get apps() {
        return lent('apps');
      },
      attachments: this.#attachments,
      uploadedAudio: this.#uploadedAudio,
      uploadedImages: this.#uploadedImages,
      uploadedFiles: this.#uploadedFiles,
      // Created on first use (it needs the finished context).
      get calls() {
        return calls();
      },
      get images() {
        return lent('images');
      },
      presence: this.#presence,
      people: new PeopleTable([...MOCK_PEOPLE, ...MESSENGER_COLLEAGUES]),
      messenger: new MessengerState(this.#data, this.#chat, placeholders),
      inbox,
      get code() {
        return lent('code');
      },
      workspace: new WorkspaceStore(
        { iso: () => this.#iso(), newId: () => this.#newId() },
        this.#scenario.seedsEmpty('listAuditEvents'),
      ),
      realtime: {
        push: (event) => {
          realtime().push(event);
        },
        get offline() {
          return realtime().offline;
        },
        lifetime,
        onAction: (listener) => {
          this.#actionListeners.add(listener);
          return () => {
            this.#actionListeners.delete(listener);
          };
        },
      },
      get agents() {
        return lent('agents');
      },
      need: (api) => this.#need(api),
      now: () => this.#now(),
      iso: () => this.#iso(),
      newId: () => this.#newId(),
      latency: (ms) => this.#latency(ms),
      emit: events,
      query: (endpoint, scope, log, ctx, variants, serve) => this.#query(endpoint, scope, log, ctx, variants, serve),
      mutation: (endpoint, log, ctx, variants, perform) => this.#mutation(endpoint, log, ctx, variants, perform),
      run: (endpoint, log, ctx, body) => this.#run(endpoint, log, ctx, body),
      page: (sequence, query) => this.#page(sequence, query),
    };
    for (const entry of this.#fragments.entries) {
      if (entry.kind === 'core') this.#addHandlers(entry.fragment);
    }
    this.#realtime = new MockRealtime(this.#context, this.#lifetime.signal, this.#presence);
  }

  request<K extends RequestEndpointId>(
    endpoint: K,
    params: EndpointParams<K>,
    ctx: CallContext,
  ): Promise<EndpointResult<K>> {
    const serve = (): Promise<EndpointResult<K>> => {
      const handler = this.#handlers.get(endpoint);
      if (!handler) return Promise.reject(new Error(DIAGNOSTIC.noHandler + endpoint));
      return handler(params, ctx) as Promise<EndpointResult<K>>;
    };
    // A core fragment's endpoint is served at once; any other after its fragment loaded (once).
    if (this.#handlers.has(endpoint)) return serve();
    return this.#instantiate(this.#fragments.entryOf(endpoint)).then(serve, (error: unknown) =>
      this.#run(endpoint, logParamsOf(params), ctx, () => Promise.reject(this.#loadFailure(error))),
    );
  }

  // ── fragments ───────────────────────────────────────────────────────────────────────────────────

  #addHandlers(fragment: AnyMockFragment): void {
    for (const [endpoint, handler] of Object.entries(fragment.handlers(this.#context))) {
      this.#handlers.set(endpoint, handler as AnyHandler);
    }
  }

  /** Loads a fragment (once): what it needs first, then its variants, the state it lends and its handlers. */
  #instantiate(entry: FragmentEntry<AnyMockFragment>): Promise<void> {
    const known = this.#instantiated.get(entry);
    if (known !== undefined) return known;
    const loading = (async () => {
      const fragment = await this.#fragments.load(entry);
      await Promise.all((fragment.needs ?? []).map((api) => this.#need(api)));
      if (fragment.data)
        Object.assign(this.#data.endpoints, resolvePlaceholders(fragment.data(this.#seed), this.#placeholders));
      Object.assign(this.#services, fragment.provides?.(this.#context));
      if (entry.kind === 'lazy') this.#addHandlers(fragment);
    })();
    // A failed load (a chunk that did not download) is tried again by the next request.
    loading.catch(() => {
      this.#instantiated.delete(entry);
    });
    this.#instantiated.set(entry, loading);
    return loading;
  }

  /** Makes sure `api`'s fragment is loaded (MockContext.need). Fragments must not need each other in a cycle. */
  #need(api: FeatureApi): Promise<void> {
    const [endpoint] = Object.keys(api.endpoints) as EndpointId[];
    if (endpoint === undefined) return Promise.resolve();
    return this.#instantiate(this.#fragments.entryOf(endpoint));
  }

  /** A fragment's module did not load (its chunk failed to download): the request fails as `unavailable`. */
  #loadFailure(error: unknown): ApiFailure {
    return error instanceof ApiFailure ? error : new ApiFailure(this.#data.errors.fragmentUnavailable.error);
  }

  // ── realtime and uploads ────────────────────────────────────────────────────────────────────────

  setRealtime(active: boolean): void {
    if (active) this.#realtime.start();
    else this.#realtime.stop();
  }

  sendRealtime(action: RealtimeAction): void {
    // Like a server, the mock hears actions only over an open connection.
    if (!this.#realtime.send(action)) return;
    for (const listener of this.#actionListeners) listener(action);
    // A fragment that answers this action but has not loaded yet (a board's `viewing` before its first request
    // finished) loads now and hears it then: the listeners its load added get the action.
    for (const entry of this.#fragments.entries) {
      if (entry.kind !== 'lazy' || this.#instantiated.has(entry) || !(entry.wakesOn ?? []).includes(action.type))
        continue;
      const before = new Set(this.#actionListeners);
      this.#instantiate(entry).then(
        () => {
          for (const listener of this.#actionListeners) if (!before.has(listener)) listener(action);
        },
        () => undefined,
      );
    }
  }

  simulateIncoming(conversationId: Id | null): Promise<null> {
    return this.#realtime.simulateIncoming(conversationId);
  }

  simulatePresence(personId: Id | null, presence: Presence | null): Promise<null> {
    return Promise.resolve(this.#realtime.simulatePresence(personId, presence));
  }

  simulateCall(conversationId: Id | null, media: CallMedia): Promise<null> {
    this.#context.calls.incoming(conversationId, media);
    return Promise.resolve(null);
  }

  simulateConnection(online: boolean): Promise<null> {
    this.#realtime.setOffline(!online);
    return Promise.resolve(null);
  }

  async startUpload(params: UploadStartParams, ctx: UploadContext): Promise<UploadOutcome> {
    const controller = new AbortController();
    this.#uploads.set(params.uploadId, controller);
    const { signal, unlink } = linkSignals(ctx.signal, controller.signal);
    try {
      return await runMockUpload(this.#context, params, { signal, onProgress: ctx.onProgress }, (attachment) => {
        this.#attachments.set(attachment.id, attachment);
        this.#keepAudio(attachment, params.file);
        this.#keepImage(attachment, params.file);
        this.#keepFile(attachment, params.file);
      });
    } finally {
      unlink();
      this.#uploads.delete(params.uploadId);
    }
  }

  /**
   * Keeps an uploaded audio or video file's bytes (a recorded voice message, a clip), so playing it later is the real
   * thing, not a generated one; the oldest go first past MOCK_AUDIO_KEEP_BYTES.
   */
  #keepAudio(attachment: Attachment, file: Blob): void {
    const type = mimeEssence(attachment.mimeType);
    if (!(PLAYABLE_MEDIA_TYPES as readonly string[]).includes(type)) return;
    this.#uploadedAudio.set(attachment.id, file.type === type ? file : file.slice(0, file.size, type));
    let kept = 0;
    for (const blob of this.#uploadedAudio.values()) kept += blob.size;
    for (const [id, blob] of this.#uploadedAudio) {
      if (kept <= MOCK_AUDIO_KEEP_BYTES) break;
      this.#uploadedAudio.delete(id);
      kept -= blob.size;
    }
  }

  /** Keeps an uploaded PNG's bytes (an inpaint's mask), so the edit can read it; the oldest go first past the cap. */
  #keepImage(attachment: Attachment, file: Blob): void {
    if (mimeEssence(attachment.mimeType) !== KEPT_IMAGE.mask) return;
    this.#uploadedImages.set(attachment.id, file);
    let kept = 0;
    for (const blob of this.#uploadedImages.values()) kept += blob.size;
    for (const [id, blob] of this.#uploadedImages) {
      if (kept <= MOCK_IMAGE_KEEP_BYTES) break;
      this.#uploadedImages.delete(id);
      kept -= blob.size;
    }
  }

  /** Keeps any uploaded file's bytes (the Code tab's Upload writes them into a project); the oldest go first. */
  #keepFile(attachment: Attachment, file: Blob): void {
    if (file.size > MOCK_FILE_KEEP_BYTES) return;
    this.#uploadedFiles.set(attachment.id, file);
    let kept = 0;
    for (const blob of this.#uploadedFiles.values()) kept += blob.size;
    for (const [id, blob] of this.#uploadedFiles) {
      if (kept <= MOCK_FILE_KEEP_BYTES) break;
      this.#uploadedFiles.delete(id);
      kept -= blob.size;
    }
  }

  cancelUpload(uploadId: string): Promise<null> {
    this.#uploads.get(uploadId)?.abort();
    return Promise.resolve(null);
  }

  // ── streams ─────────────────────────────────────────────────────────────────────────────────────

  cancelStream(streamId: string, ctx: CallContext): Promise<null> {
    const variants = this.#data.endpoints.cancelMessage;
    return this.#run('cancelMessage', null, ctx, async (signal) => {
      const behavior = mutationBehavior(this.#scenario.next('cancelMessage'));
      if (behavior === 'pend') return pendUntilAborted(signal);
      await sleep(this.#latency(behavior === 'slow' ? MOCK_TIMING.slowRequestMs : MOCK_TIMING.requestMs), signal);
      const active = this.#streams.get(streamId);
      if (!active) throw new ApiFailure(this.#data.errors.streamNotActive.error);
      // A refused cancel still ends the stream for this client: with `message.error` instead of `stopped`.
      active.stop = behavior === 'fail' ? { kind: 'refuse', error: variants.error.error } : { kind: 'cancel' };
      active.controller.abort();
      if (behavior === 'fail') throw new ApiFailure(variants.error.error);
      return variants.success;
    });
  }

  async startStream(params: StreamStartParams, ctx: StreamContext): Promise<StreamOutcome> {
    if (params.kind === 'code') return this.#codeStream(params, ctx);
    const endpoint: EndpointId = STREAM_ENDPOINTS[params.kind];
    const variants = this.#data.endpoints[STREAM_ENDPOINTS[params.kind]];
    const plan = streamPlan(this.#scenario.next(endpoint));
    const reasoning = REASONING_MODEL_IDS.has(params.request.modelId ?? DEFAULT_MODEL_ID);
    const active: ActiveStream = {
      conversationId: params.conversationId,
      accepted: false,
      controller: new AbortController(),
      stop: undefined,
    };
    // Registered before the first await, so a cancel sent right after the start always finds it.
    this.#streams.set(params.streamId, active);
    const { signal, unlink } = linkSignals(ctx.signal, this.#lifetime.signal, active.controller.signal);
    const logParams =
      params.kind === 'send'
        ? {
            conversationId: params.conversationId,
            clientMessageId: params.request.clientMessageId,
            assistantClientMessageId: params.request.assistantClientMessageId,
          }
        : {
            conversationId: params.conversationId,
            messageId: params.messageId,
            assistantClientMessageId: params.request.assistantClientMessageId,
          };
    try {
      // A send may get a special reply (a canvas draft, an app, a picture, a knowledge answer: ./mock/special-replies.ts).
      const special = params.kind === 'send' ? await this.#specialReply(params) : null;
      const script = special?.script ?? (reasoning ? variants.reasoningStream : variants.stream);
      const bindPart = special === null ? (part: MessagePart) => part : (part: MessagePart) => special.bind(part);
      const outcome = await this.#stream(params, plan, script, bindPart, active, signal, ctx.onEvent);
      if (outcome.kind === 'error') this.#log.record(endpoint, logParams, 'error', outcome.error);
      else this.#log.record(endpoint, logParams, outcome.kind === 'stopped' ? 'cancelled' : 'ok');
      return outcome;
    } catch (error) {
      const body = error instanceof ApiFailure ? error.body : undefined;
      this.#log.record(endpoint, logParams, signal.aborted ? 'cancelled' : 'error', body);
      throw error;
    } finally {
      unlink();
      this.#streams.delete(params.streamId);
      if (active.accepted) this.#chat.streamingIds.delete(params.conversationId);
    }
  }

  /** The special reply a send gets (loads the module and the fragments it reads on the first send), or null. */
  async #specialReply(params: Extract<ChatStreamParams, { readonly kind: 'send' }>): Promise<SpecialReply | null> {
    try {
      const replies = await import('./mock/special-replies.ts');
      await Promise.all(replies.SPECIAL_REPLY_APIS.map((api) => this.#need(api)));
      return replies.planSpecialReply(this.#context, params.conversationId, params.request);
    } catch (error) {
      throw this.#loadFailure(error);
    }
  }

  /** A coding session's reply: the code workspace plays the agent; cancel and logging work as for chat. */
  async #codeStream(
    params: Extract<StreamStartParams, { readonly kind: 'code' }>,
    ctx: StreamContext,
  ): Promise<StreamOutcome> {
    const endpoint: EndpointId = 'sendCodeMessage';
    const plan = streamPlan(this.#scenario.next(endpoint));
    const active: ActiveStream = {
      conversationId: params.sessionId,
      accepted: true,
      controller: new AbortController(),
      stop: undefined,
    };
    this.#streams.set(params.streamId, active);
    const { signal, unlink } = linkSignals(ctx.signal, this.#lifetime.signal, active.controller.signal);
    const logParams = {
      sessionId: params.sessionId,
      assistantClientMessageId: params.request.assistantClientMessageId,
    };
    try {
      await this.#need(codeApi).catch((error: unknown) => {
        throw this.#loadFailure(error);
      });
      const code = this.#context.code;
      // The code fragment's own error (its data module is loaded with it, so this costs no request).
      if (!code) throw new ApiFailure((await import('../../mocks/code.mock.ts')).codeErrors.disabled.error);
      const outcome = await code.stream(
        params.sessionId,
        params.request,
        { signal, onEvent: ctx.onEvent, plan, stop: () => active.stop },
        this.#deltaSink,
      );
      if (outcome.kind === 'error') this.#log.record(endpoint, logParams, 'error', outcome.error);
      else this.#log.record(endpoint, logParams, outcome.kind === 'stopped' ? 'cancelled' : 'ok');
      return outcome;
    } catch (error) {
      const body = error instanceof ApiFailure ? error.body : undefined;
      this.#log.record(endpoint, logParams, signal.aborted ? 'cancelled' : 'error', body);
      if (signal.aborted && active.stop)
        return { kind: 'error', error: this.#data.errors.cancelledBeforeStart.error, partial: null };
      throw error;
    } finally {
      unlink();
      this.#streams.delete(params.streamId);
    }
  }

  async #stream(
    params: ChatStreamParams,
    plan: StreamPlan,
    script: MockStreamVariants,
    bindPart: (part: MessagePart) => MessagePart,
    active: ActiveStream,
    signal: AbortSignal,
    onEvent: (event: StreamLifecycleEvent) => void,
  ): Promise<StreamOutcome> {
    const { errors } = this.#data;
    try {
      await sleep(this.#latency(MOCK_TIMING.streamAcceptMs), signal);
    } catch (error) {
      if (active.stop) return { kind: 'error', error: errors.cancelledBeforeStart.error, partial: null };
      throw error;
    }
    if (plan === 'errorBeforeStart') throw new ApiFailure(script.errorBeforeStart.error);
    const { thread, attachments } = this.#validateStream(params, active);

    const slow = plan === 'slow' ? MOCK_TIMING.slowTokenFactor : 1;
    const firstTokenMs = plan === 'loading' ? script.loading.firstTokenDelayMs : MOCK_TIMING.firstTokenMs * slow;
    const events =
      plan === 'empty' ? script.empty : plan === 'errorMidStream' ? script.errorMidStream : script.populated;
    const run: StreamRun = {
      params,
      active,
      onEvent,
      thread,
      docId: params.request.assistantClientMessageId,
      attachments,
      bindPart,
      assistant: undefined,
      content: '',
    };
    try {
      for (const event of events) {
        const outcome = this.#play(run, event);
        if (outcome) return outcome;
        if (event.type === 'message.created') await sleep(this.#latency(firstTokenMs), signal);
        else if (event.type === 'message.delta') await sleep(this.#latency(this.#tokenMs * slow), signal);
        else if (event.type === 'message.part') await sleep(this.#latency(this.#tokenMs * PART_TOKENS * slow), signal);
      }
    } catch (error) {
      // Only the pacing waits throw, and only when aborted; anything else is a bug and must surface.
      if (!signal.aborted) throw error;
      // Interrupted: by a cancel (stopped / refused), or by the client going away (finish as stopped so
      // the store and markdown.worker are left consistent; nobody receives the outcome).
      if (!run.assistant) {
        if (active.stop) return { kind: 'error', error: errors.cancelledBeforeStart.error, partial: null };
        throw error;
      }
      return active.stop?.kind === 'refuse'
        ? this.#finishWithError(run, run.assistant, active.stop.error)
        : this.#finish(run, { ...run.assistant, content: run.content, status: 'stopped' });
    }
    throw new Error('MockBackend: stream script has no terminal event');
  }

  /** Request checks a server makes before accepting a stream. Returns the conversation's thread. */
  #validateStream(
    params: ChatStreamParams,
    active: ActiveStream,
  ): { readonly thread: ThreadStore; readonly attachments: readonly Attachment[] } {
    const { errors } = this.#data;
    const thread = this.#chat.conversations.thread(params.conversationId);
    if (!thread) throw new ApiFailure(errors.conversationNotFound.error);
    for (const other of this.#streams.values()) {
      if (other.accepted && other.conversationId === params.conversationId) {
        throw new ApiFailure(errors.streamInProgress.error);
      }
    }
    const attachments: Attachment[] = [];
    if (params.kind === 'send') {
      if (params.request.content.trim().length === 0) throw new ApiFailure(errors.emptyContent.error);
      for (const attachmentId of params.request.attachmentIds ?? []) {
        const attachment = this.#attachments.get(attachmentId);
        if (!attachment) throw new ApiFailure(errors.attachmentNotFound.error);
        attachments.push(attachment);
      }
    } else if (params.kind === 'edit') {
      if (params.request.content.trim().length === 0) throw new ApiFailure(errors.emptyContent.error);
      const target = thread.find(params.messageId);
      if (!target) throw new ApiFailure(errors.messageNotFound.error);
      if (target.role !== 'user') throw new ApiFailure(errors.notEditable.error);
    } else {
      const target = thread.find(params.messageId);
      if (!target) throw new ApiFailure(errors.messageNotFound.error);
      if (target.role !== 'assistant') throw new ApiFailure(errors.notRegenerable.error);
    }
    // Synchronously after the checks: of two concurrent POSTs, the first one checked wins.
    active.accepted = true;
    this.#chat.streamingIds.add(params.conversationId);
    return { thread, attachments };
  }

  /** Applies one script event; returns the outcome when it was terminal. */
  #play(run: StreamRun, event: StreamEvent): StreamOutcome | undefined {
    const { params, thread } = run;
    switch (event.type) {
      case 'message.accepted': {
        if (params.kind === 'edit') {
          const target = thread.find(params.messageId);
          if (!target) return undefined;
          const { versions: _versions, parts, ...original } = target;
          // The files stay with the edited copy; its text is the edit, as the user wrote it (never resolved).
          const files = (parts ?? []).filter((part) => part.type === 'attachment');
          const edited: Message = {
            ...original,
            id: this.#newId(),
            clientMessageId: params.request.clientMessageId,
            content: params.request.content,
            createdAt: this.#iso(),
            editedAt: this.#iso(),
            ...(files.length > 0 ? { parts: [{ type: 'text', text: params.request.content }, ...files] } : {}),
          };
          const stored = this.#chat.branches.fork(params.conversationId, thread, edited);
          this.#chat.touch(params.conversationId, stored);
          run.onEvent({ type: 'message.accepted', message: stored });
          return undefined;
        }
        if (params.kind !== 'send') return undefined;
        const { request } = params;
        const previous = thread.at(thread.total);
        const parts: MessagePart[] | undefined =
          run.attachments.length > 0
            ? [
                { type: 'text', text: request.content },
                ...run.attachments.map((attachment): MessagePart => ({ type: 'attachment', attachment })),
              ]
            : undefined;
        const user: Message = {
          ...event.message,
          id: this.#newId(),
          clientMessageId: request.clientMessageId,
          conversationId: params.conversationId,
          // The echo of what the user sent (never placeholder-resolved).
          content: request.content,
          position: thread.total + 1,
          createdAt: this.#iso(),
          ...(previous ? { parentId: previous.id } : {}),
          ...(request.replyToId === undefined ? {} : { replyToId: request.replyToId }),
          ...(parts ? { parts } : {}),
        };
        thread.append(user);
        this.#chat.touch(params.conversationId, user);
        run.onEvent({ type: 'message.accepted', message: user });
        return undefined;
      }
      case 'message.created': {
        const target = params.kind === 'regenerate' ? thread.find(params.messageId) : undefined;
        const parentId = target ? target.parentId : thread.at(thread.total)?.id;
        const assistant: Message = {
          ...event.message,
          id: this.#newId(),
          clientMessageId: params.request.assistantClientMessageId,
          conversationId: params.conversationId,
          content: run.content,
          position: target ? target.position : thread.total + 1,
          createdAt: this.#iso(),
          model: params.request.modelId ?? DEFAULT_MODEL_ID,
          ...(parentId === undefined ? {} : { parentId }),
          ...(target ? { replacesMessageId: target.id } : {}),
        };
        // A regenerated reply is a new version beside the one it replaces (the branch table keeps that one).
        if (target) run.assistant = this.#chat.branches.fork(params.conversationId, thread, assistant);
        else {
          thread.append(assistant);
          run.assistant = assistant;
        }
        this.#chat.touch(params.conversationId, run.assistant, { preview: false });
        this.#deltaSink({ type: 'stream.open', docId: run.docId, initialText: run.content });
        run.onEvent({ type: 'message.created', message: run.assistant });
        return undefined;
      }
      case 'message.part': {
        if (!run.assistant) return undefined;
        const part = run.bindPart(event.part);
        const parts = [...(run.assistant.parts ?? [])];
        parts[Math.min(event.index, parts.length)] = part;
        run.assistant = { ...run.assistant, parts };
        thread.replace(run.assistant);
        run.onEvent({ type: 'message.part', messageId: run.assistant.id, index: event.index, part });
        return undefined;
      }
      case 'message.delta': {
        if (!run.assistant) return undefined;
        run.content += event.delta;
        run.assistant = { ...run.assistant, content: run.content };
        thread.replace(run.assistant);
        this.#deltaSink({ type: 'stream.append', docId: run.docId, seq: event.seq, delta: event.delta });
        return undefined;
      }
      case 'message.completed':
      case 'message.stopped': {
        if (!run.assistant) return undefined;
        const parts = event.message.parts?.map(run.bindPart);
        return this.#finish(run, {
          ...run.assistant,
          content: event.message.content,
          status: event.message.status,
          ...(parts === undefined ? {} : { parts }),
        });
      }
      case 'message.error':
        return run.assistant ? this.#finishWithError(run, run.assistant, event.error) : undefined;
      case 'tool.request':
      case 'message.activity':
        // Chat scripts never ask the client to run tools, nor say what a turn does between parts (coding sessions).
        return undefined;
    }
  }

  /** Terminal success or stop: store, announce, close the render document. */
  #finish(run: StreamRun, finished: Message): StreamOutcome {
    // The reply's token use (Message.usage), as a server reports it at the end of a stream.
    // The output-safety verdict (Message.safety), as a backend's classifier sets it (./mock/moderation.ts).
    const message = withSafety(withUsage(finished, run.thread), run.params);
    run.thread.replace(message);
    this.#chat.touch(run.params.conversationId, message);
    this.#deltaSink({ type: 'stream.end', docId: run.docId, status: message.status, content: message.content });
    if (message.status === 'stopped') {
      run.onEvent({ type: 'message.stopped', message });
      return { kind: 'stopped', message };
    }
    run.onEvent({ type: 'message.completed', message });
    return { kind: 'completed', message };
  }

  /** Terminal failure: the partial reply is kept with status `error`. */
  #finishWithError(run: StreamRun, assistant: Message, error: ApiErrorBody): StreamOutcome {
    const partial: Message = { ...assistant, content: run.content, status: 'error', error };
    run.thread.replace(partial);
    this.#chat.touch(run.params.conversationId, partial);
    this.#deltaSink({ type: 'stream.end', docId: run.docId, status: partial.status, content: partial.content });
    run.onEvent({ type: 'message.error', messageId: partial.id, error });
    return { kind: 'error', error, partial };
  }

  // ── dev ─────────────────────────────────────────────────────────────────────────────────────────

  preloadMessages(conversationId: Id, count: number): Promise<null> {
    this.#chat.preload(conversationId, count);
    // A conversation the import made a session of: that session's turns come from the new thread.
    const imported = this.#chat.conversations.get(conversationId)?.session;
    if (imported !== undefined && this.#services.code !== undefined)
      this.#context.code?.forgetImportedChat(imported.id);
    return Promise.resolve(null);
  }

  requestLog(): readonly RequestLogEntry[] {
    return this.#log.entries();
  }

  dispose(): void {
    this.#lifetime.abort();
    this.#realtime.stop();
  }

  // ── plumbing ────────────────────────────────────────────────────────────────────────────────────

  #latency(ms: number): number {
    return ms * this.#scale;
  }

  #iso(): string {
    return new Date(this.#now()).toISOString();
  }

  #page<T>(sequence: Sequence<T>, query: PageQuery): CursorPage<T> {
    const result = paginate(sequence, query);
    if (!result.ok) throw new ApiFailure(this.#data.errors.invalidPageQuery.error);
    return result.page;
  }

  /** Logs the request when it settles; links the caller's signal with the backend's lifetime. */
  async #run<T>(
    endpoint: EndpointId,
    params: unknown,
    ctx: CallContext,
    body: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const { signal, unlink } = linkSignals(ctx.signal, this.#lifetime.signal);
    try {
      // The simulated connection is down: nothing reaches the server (after the usual latency, like a timeout).
      if (this.#realtime.offline) {
        await sleep(this.#latency(MOCK_TIMING.requestMs), signal);
        throw new ApiFailure(this.#data.messaging.errors.offline.error);
      }
      const value = await body(signal);
      this.#log.record(endpoint, params, 'ok');
      return value;
    } catch (error) {
      const failure = error instanceof ApiFailure ? error.body : undefined;
      this.#log.record(endpoint, params, signal.aborted ? 'cancelled' : 'error', failure);
      throw error;
    } finally {
      unlink();
    }
  }

  /** A GET: scenario behavior, latency, then `serve`. */
  #query<T>(
    endpoint: EndpointId,
    scope: string | undefined,
    params: unknown,
    ctx: CallContext,
    variants: { readonly error: { readonly error: ApiErrorBody }; readonly loading: { readonly delayMs: number } },
    serve: (mode: 'serve' | 'empty') => T,
  ): Promise<T> {
    return this.#run(endpoint, params, ctx, async (signal) => {
      const behavior = queryBehavior(this.#scenario.next(endpoint, scope));
      if (behavior === 'pend') return pendUntilAborted(signal);
      await sleep(this.#latency(behavior === 'slow' ? variants.loading.delayMs : MOCK_TIMING.requestMs), signal);
      if (behavior === 'fail') throw new ApiFailure(variants.error.error);
      return serve(behavior === 'empty' ? 'empty' : 'serve');
    });
  }

  /** A POST/PATCH: scenario behavior, latency, then `perform` (in-memory mutation). */
  #mutation<T>(
    endpoint: EndpointId,
    params: unknown,
    ctx: CallContext,
    variants: { readonly error: { readonly error: ApiErrorBody } },
    perform: () => T,
  ): Promise<T> {
    return this.#run(endpoint, params, ctx, async (signal) => {
      const behavior = mutationBehavior(this.#scenario.next(endpoint));
      if (behavior === 'pend') return pendUntilAborted(signal);
      await sleep(this.#latency(behavior === 'slow' ? MOCK_TIMING.slowRequestMs : MOCK_TIMING.requestMs), signal);
      if (behavior === 'fail') throw new ApiFailure(variants.error.error);
      return perform();
    });
  }
}
