/**
 * The event catalog: every event the platform publishes to the outside world, typed and versioned. ONE list, shared
 * by the two ways out:
 *  - webhooks (the developers API, ./developers.ts): a webhook subscribes to event types; the backend POSTs an
 *    `EventEnvelope` to its URL, signed;
 *  - plugins (./plugin-manifest.ts): a plugin's manifest lists the events it handles; the app forwards each one to the
 *    plugin's sandbox, but only when the plugin also holds the event's `pluginPermission`.
 *
 * Versioning: `EVENT_CATALOG_VERSION` names this list. An event's `version` grows when its payload changes in a way an
 * old receiver would misread (a field removed, renamed or retyped); adding a field never bumps it. A backend keeps
 * sending the version a webhook was created with until its owner moves it on. Never reuse a type for another meaning.
 *
 * Dependency-light on purpose (types and constants only): the app, the API worker, the docs page and tooling read it.
 */
import type { Id, IsoTimestamp } from './app-contract.generated.ts';

/** The catalog's own version (a date): a new event, or a new version of one, moves it. */
export const EVENT_CATALOG_VERSION = '2026-10-16';

/** The groups the pickers and the docs page list events under. */
export const EVENT_GROUPS = ['messages', 'conversations', 'tasks', 'files', 'apps', 'integrations'] as const;
export type EventGroup = (typeof EVENT_GROUPS)[number];

/**
 * A plugin permission an event needs (./plugin-manifest.ts lists them all). Declared here, not imported, so the
 * catalog stays the root of the graph: the manifest checks its own list covers these.
 */
export type EventPluginPermission = 'messages.read' | 'conversations.read';

/** A reference to something an event is about: its id and, when it has one, its title (data). */
export interface EventRef {
  readonly id: Id;
  readonly title?: string;
}

/** Each event type's payload (`EventEnvelope.data`). Ids, never secrets; text only where the event is about text. */
export interface EventPayloads {
  readonly 'message.created': {
    readonly conversationId: Id;
    readonly messageId: Id;
    /** Who wrote it: a person (`user`, in a group conversation any member) or the assistant. */
    readonly role: 'user' | 'assistant';
    readonly authorId: Id;
    /** The message's plain text (Markdown source). */
    readonly text: string;
  };
  readonly 'message.updated': {
    readonly conversationId: Id;
    readonly messageId: Id;
    readonly text: string;
  };
  readonly 'message.deleted': { readonly conversationId: Id; readonly messageId: Id };
  readonly 'conversation.created': { readonly conversation: EventRef; readonly createdBy: Id };
  readonly 'conversation.shared': {
    readonly conversation: EventRef;
    readonly sharedBy: Id;
    /** Who may open it now: invited people, or anyone with the link. */
    readonly audience: 'people' | 'link';
  };
  readonly 'task.assigned': { readonly task: EventRef; readonly assigneeId: Id; readonly assignedBy: Id };
  readonly 'task.completed': { readonly task: EventRef; readonly completedBy: Id };
  readonly 'file.uploaded': {
    readonly file: EventRef;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly uploadedBy: Id;
  };
  readonly 'app.published': { readonly app: EventRef; readonly publishedBy: Id };
  readonly 'integration.installed': { readonly integration: EventRef; readonly installedBy: Id };
  readonly 'integration.uninstalled': { readonly integration: EventRef; readonly uninstalledBy: Id };
}

export type EventType = keyof EventPayloads;

/** One event as it travels: a webhook's request body, and what a plugin's handler receives. */
export interface EventEnvelope<T extends EventType = EventType> {
  /** Unique per event; a redelivery repeats it (receivers dedupe on it). */
  readonly id: Id;
  readonly type: T;
  /** The payload's version (`EventSpec.version`). */
  readonly version: number;
  readonly createdAt: IsoTimestamp;
  readonly data: EventPayloads[T];
}

/** What the catalog says about one event type. Its title and description are copy (`platform.events.types.<key>`). */
export interface EventSpec<T extends EventType = EventType> {
  readonly type: T;
  /** The copy key's last segment (`platform.events.types.messageCreated`). */
  readonly key: string;
  readonly group: EventGroup;
  /** The payload's current version. */
  readonly version: number;
  /** Who may subscribe: webhooks, plugins, or both. */
  readonly webhooks: boolean;
  readonly plugins: boolean;
  /** The permission a plugin needs on top of listing the event (absent: none). */
  readonly pluginPermission?: EventPluginPermission;
  /** A sample payload: the docs page shows it, the "send a test event" delivery sends it. Fictional data. */
  readonly example: EventPayloads[T];
}

/** Types one entry: its example by its type, and its copy key kept literal (the catalog's copy is typed by it). */
const spec = <T extends EventType, const K extends string>(
  value: EventSpec<T> & { readonly key: K },
): EventSpec<T> & { readonly key: K } => value;

/** The catalog, in the order the pickers and the docs list it. */
export const EVENT_CATALOG = [
  spec({
    type: 'message.created',
    key: 'messageCreated',
    group: 'messages',
    version: 1,
    webhooks: true,
    plugins: true,
    pluginPermission: 'messages.read',
    example: {
      conversationId: 'conv_8Kd2',
      messageId: 'msg_31Fq',
      role: 'user',
      authorId: 'usr_4Tb9',
      text: 'Can you summarise the launch plan?',
    },
  }),
  spec({
    type: 'message.updated',
    key: 'messageUpdated',
    group: 'messages',
    version: 1,
    webhooks: true,
    plugins: true,
    pluginPermission: 'messages.read',
    example: {
      conversationId: 'conv_8Kd2',
      messageId: 'msg_31Fq',
      text: 'Can you summarise the launch plan in five points?',
    },
  }),
  spec({
    type: 'message.deleted',
    key: 'messageDeleted',
    group: 'messages',
    version: 1,
    webhooks: true,
    plugins: true,
    pluginPermission: 'messages.read',
    example: { conversationId: 'conv_8Kd2', messageId: 'msg_31Fq' },
  }),
  spec({
    type: 'conversation.created',
    key: 'conversationCreated',
    group: 'conversations',
    version: 1,
    webhooks: true,
    plugins: true,
    pluginPermission: 'conversations.read',
    example: { conversation: { id: 'conv_8Kd2', title: 'Launch plan' }, createdBy: 'usr_4Tb9' },
  }),
  spec({
    type: 'conversation.shared',
    key: 'conversationShared',
    group: 'conversations',
    version: 1,
    webhooks: true,
    plugins: true,
    pluginPermission: 'conversations.read',
    example: { conversation: { id: 'conv_8Kd2', title: 'Launch plan' }, sharedBy: 'usr_4Tb9', audience: 'link' },
  }),
  spec({
    type: 'task.assigned',
    key: 'taskAssigned',
    group: 'tasks',
    version: 1,
    webhooks: true,
    plugins: false,
    example: {
      task: { id: 'tsk_7Hn1', title: 'Draft the press note' },
      assigneeId: 'usr_2Lp5',
      assignedBy: 'usr_4Tb9',
    },
  }),
  spec({
    type: 'task.completed',
    key: 'taskCompleted',
    group: 'tasks',
    version: 1,
    webhooks: true,
    plugins: false,
    example: { task: { id: 'tsk_7Hn1', title: 'Draft the press note' }, completedBy: 'usr_2Lp5' },
  }),
  spec({
    type: 'file.uploaded',
    key: 'fileUploaded',
    group: 'files',
    version: 1,
    webhooks: true,
    plugins: false,
    example: {
      file: { id: 'fil_9Qc3', title: 'Q3 report.pdf' },
      mimeType: 'application/pdf',
      sizeBytes: 482_113,
      uploadedBy: 'usr_4Tb9',
    },
  }),
  spec({
    type: 'app.published',
    key: 'appPublished',
    group: 'apps',
    version: 1,
    webhooks: true,
    plugins: false,
    example: { app: { id: 'app_5Wm8', title: 'Habit tracker' }, publishedBy: 'usr_4Tb9' },
  }),
  spec({
    type: 'integration.installed',
    key: 'integrationInstalled',
    group: 'integrations',
    version: 1,
    webhooks: true,
    plugins: false,
    example: { integration: { id: 'int_ticketing', title: 'Ticket desk' }, installedBy: 'usr_4Tb9' },
  }),
  spec({
    type: 'integration.uninstalled',
    key: 'integrationUninstalled',
    group: 'integrations',
    version: 1,
    webhooks: true,
    plugins: false,
    example: { integration: { id: 'int_ticketing', title: 'Ticket desk' }, uninstalledBy: 'usr_4Tb9' },
  }),
] as const satisfies readonly EventSpec[];

/** Every event type, in catalog order. */
export const EVENT_TYPES: readonly EventType[] = EVENT_CATALOG.map((entry) => entry.type);

const BY_TYPE: ReadonlyMap<string, EventSpec> = new Map(EVENT_CATALOG.map((entry) => [entry.type, entry]));

export const isEventType = (value: unknown): value is EventType => typeof value === 'string' && BY_TYPE.has(value);

/** An event type as JSON Schema, for OpenAPI. */
export function eventTypeJsonSchema(): Readonly<Record<string, unknown>> {
  return {
    type: 'string',
    enum: [...EVENT_TYPES],
    description: 'An event type of the catalog (src/api/contract/events.ts).',
  };
}

/** The catalog entry of a type. */
export function eventSpec<T extends EventType>(type: T): EventSpec<T> {
  // Every EventType has an entry (tests/unit/plugins/catalogs.test.ts › every EventType has one entry).
  return BY_TYPE.get(type) as EventSpec<T>;
}

/** The sample envelope of a type (the docs page, a webhook's test delivery). */
export function exampleEnvelope<T extends EventType>(type: T, id: Id, createdAt: IsoTimestamp): EventEnvelope<T> {
  const entry = eventSpec(type);
  return { id, type, version: entry.version, createdAt, data: entry.example };
}
