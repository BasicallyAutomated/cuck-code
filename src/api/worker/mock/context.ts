/**
 * What MockBackend lends each feature's mock fragment (`./<feature>.ts`): the dataset, the scenario, the
 * clock and id source, and the three request shapes that apply the `?mock=` grammar the same way for every
 * endpoint — `query` (GET), `mutation` (POST/PATCH/DELETE) and `run` (anything paced by hand).
 *
 * A fragment's handlers are `(mock: MockContext) => HandlersFor<typeof featureApi>`: they may keep their own
 * in-memory state in the closure (it lives as long as the backend) and hold no data of their own — every string
 * served comes from src/mocks (tests/unit/api/worker-holds-no-data.test.ts). A fragment the backend loads on demand
 * (./fragments.ts) is a `MockFragment`: its handlers plus its data, the fragments whose state it uses and the state
 * it lends others.
 */
import type {
  ApiError,
  ApiEvent,
  Attachment,
  CursorPage,
  EndpointId,
  FeatureApi,
  Id,
  PageQuery,
  Presence,
  RealtimeAction,
  RealtimeEvent,
} from '../../contract/index.ts';
import type { MockDataset } from '../../../mocks/index.ts';
import type { Sequence } from '../../../mocks/paginate.ts';
import type { PlaceholderValues } from '../../../mocks/placeholders.ts';
import type { CallContext, HandlersFor } from '../backend.ts';
import type { ScenarioState } from '../mock-scenario.ts';
import type { AppStore } from './app-store.ts';
import type { AgentsStore } from './agents-store.ts';
import type { ChatStore } from './chat-store.ts';
import type { CodeWorkspace } from './code-workspace.ts';
import type { DocumentStore } from './document-store.ts';
import type { ImageStore } from './image-store.ts';
import type { CallSimulation } from './calls.ts';
import type { NotificationInbox } from './inbox.ts';
import type { MessengerState } from './messenger-state.ts';
import type { WorkspaceStore } from './workspace-store.ts';
import type { PeopleTable } from './people.ts';

/** The realtime connection as the fragments see it (MockRealtime). */
export interface MockRealtimeLink {
  /** Pushes a server event to the client while the connection is open (dropped otherwise: the client resyncs). */
  push(event: RealtimeEvent): void;
  /** The simulated connection is down (`window.__app.simulateConnection(false)`): requests fail with `network`. */
  readonly offline: boolean;
  /** Aborted when the backend is disposed: simulated activity stops with it. */
  readonly lifetime: AbortSignal;
  /**
   * Listens to the actions the client sends while connected (`typing`, `viewing`, voice mode's audio, a call's
   * negotiation). Returns the unsubscribe.
   */
  onAction(listener: (action: RealtimeAction) => void): () => void;
}

export interface MockContext {
  readonly seed: number;
  /**
   * The organisation the device chose (the request's `x-cuck-account` on the engine); null: none. Honoured, as the
   * engine does, only when the sample person belongs to it (./organizations.ts).
   */
  readonly account: string | null;
  /** The dataset with `{appName}`-style placeholders resolved. */
  readonly data: MockDataset;
  readonly placeholders: PlaceholderValues;
  readonly scenario: ScenarioState;
  /** Conversations and threads (shared by the chat endpoints, streams and the realtime simulation). */
  readonly chat: ChatStore;
  /** Markdown documents and their versions (the documents endpoints, and the chat canvas's replies). Lent by documents. */
  readonly documents: DocumentStore;
  /** Hosted apps, their versions and data (the apps endpoints, and the chat's app replies). Lent by apps. */
  readonly apps: AppStore;
  /** Files uploaded in this session, by attachment id (messages can attach them). */
  readonly attachments: ReadonlyMap<Id, Attachment>;
  /**
   * The bytes of audio and video uploaded this session (voice messages, clips), by attachment id: what `fetchAudio`
   * and `fetchAttachmentMedia` play.
   */
  readonly uploadedAudio: ReadonlyMap<Id, Blob>;
  /** The bytes of pictures uploaded this session (an inpaint's mask), by attachment id. */
  readonly uploadedImages: ReadonlyMap<Id, Blob>;
  /** The bytes of any file uploaded this session (the Code tab's Upload), by attachment id, the newest kept. */
  readonly uploadedFiles: ReadonlyMap<Id, Blob>;
  /** The calls simulation (the call endpoints, and the incoming-call dev hook). */
  readonly calls: CallSimulation;
  /** Image generations and their pictures (the images endpoints, and the chat's image replies). Lent by images. */
  readonly images: ImageStore;
  /** Presence changes the realtime simulation made, by person id: fragments that serve people apply them. */
  readonly presence: ReadonlyMap<Id, Presence>;
  /** Everyone a conversation can be started with (fragments that serve people add theirs). */
  readonly people: PeopleTable;
  /** Messenger mode: reactions, thread replies, read markers (shared by the messaging endpoints and simulation). */
  readonly messenger: MessengerState;
  /** The notification center's list (fragments add what happens: an unread direct message, a mention). */
  readonly inbox: NotificationInbox;
  /**
   * The coding workspace (projects, sandboxes, agent sessions); null when `CAPABILITIES.code.enabled` is off. Lent
   * by code.
   */
  readonly code: CodeWorkspace | null;
  /** The one workspace: its hidden id, the people a project can add, project invitations, the audit log (L.11). */
  readonly workspace: WorkspaceStore;
  readonly realtime: MockRealtimeLink;
  /**
   * The agent and tools state (the agents endpoints; replies read a conversation's knowledge bases from it). Lent by
   * agents.
   */
  readonly agents: AgentsStore;
  /**
   * Loads another feature's fragment (once): what a handler awaits before it reads state that fragment lends
   * (`mock.apps`, `mock.agents`, …) when it does not list it in `needs`. Reading lent state before its fragment
   * loaded throws a developer error.
   */
  need(api: FeatureApi): Promise<void>;
  now(): number;
  iso(): string;
  newId(): string;
  /** Scales a simulated latency (`latencyScale`). */
  latency(ms: number): number;
  /** Pushes a realtime event / status / session change to the main thread. */
  emit(event: ApiEvent): void;
  /** A GET: scenario behavior, latency, then `serve` (`empty` when the scenario asks for the variant). */
  query<T>(
    endpoint: EndpointId,
    scope: string | undefined,
    log: unknown,
    ctx: CallContext,
    variants: { readonly error: ApiError; readonly loading: { readonly delayMs: number } },
    serve: (mode: 'serve' | 'empty') => T,
  ): Promise<T>;
  /** A POST/PATCH/DELETE: scenario behavior, latency, then `perform` (the in-memory change). */
  mutation<T>(
    endpoint: EndpointId,
    log: unknown,
    ctx: CallContext,
    variants: { readonly error: ApiError },
    perform: () => T,
  ): Promise<T>;
  /** Logs the request when it settles; `body` gets a signal linked with the backend's lifetime. */
  run<T>(endpoint: EndpointId, log: unknown, ctx: CallContext, body: (signal: AbortSignal) => Promise<T>): Promise<T>;
  /** One page of an ascending collection (`validation` error for a bad query). */
  page<T>(sequence: Sequence<T>, query: PageQuery): CursorPage<T>;
}

/** A feature's mock handlers. */
export type MockFeature<A extends FeatureApi> = (mock: MockContext) => HandlersFor<A>;

/** State a fragment lends the others (created when it loads): see the fields of the same name above. */
export interface MockServices {
  readonly documents: DocumentStore;
  readonly apps: AppStore;
  readonly images: ImageStore;
  readonly code: CodeWorkspace | null;
  readonly agents: AgentsStore;
}

/**
 * A fragment the mock backend's table lists (./fragments.ts). The backend loads, in order: the fragments in
 * `needs`, then merges `data` (placeholders resolved) into `mock.data.endpoints`, then `provides` (the state it
 * lends), then `handlers`.
 */
export interface MockFragment<A extends FeatureApi> {
  /** The feature's variants (src/mocks/<feature>.mock.ts); a core fragment's are in src/mocks/core.ts instead. */
  readonly data?: (seed: number) => Partial<MockDataset['endpoints']>;
  /** Fragments whose lent state these handlers read. */
  readonly needs?: readonly FeatureApi[];
  /** The state this fragment lends the others. */
  readonly provides?: (mock: MockContext) => Partial<MockServices>;
  readonly handlers: MockFeature<A>;
}
