/**
 * Plugin events: which realtime event (src/api/contract/realtime.ts) becomes which catalog event
 * (src/api/contract/events.ts) for the plugins, and who may receive it. A plugin receives a catalog event when its
 * manifest lists it AND it holds the event's `pluginPermission` (the sandbox's protocol checks the same again).
 *
 * `FROM_REALTIME` has one entry per catalog event with `plugins: true` (tests/unit/plugins/events.test.tsx fails until
 * a new one says which realtime event it comes from). Light on purpose (no React): PluginHost forwards, tests call it.
 */
import {
  eventSpec,
  type ApiEvent,
  type EventEnvelope,
  type EventPayloads,
  type EventType,
  type Id,
  type IsoTimestamp,
  type PluginManifest,
} from '../../api/contract/index.ts';

/** One occurrence of a catalog event: its envelope's id (the same for a repeat of it), time and payload. */
interface Occurrence<T extends EventType> {
  readonly id: Id;
  readonly createdAt: IsoTimestamp;
  readonly data: EventPayloads[T];
}

type FromRealtime = { readonly [T in EventType]?: (event: ApiEvent, now: IsoTimestamp) => Occurrence<T> | null };

const FROM_REALTIME = {
  'message.created': (event) =>
    event.type === 'message.created'
      ? {
          id: event.message.id,
          createdAt: event.message.createdAt,
          data: {
            conversationId: event.message.conversationId,
            messageId: event.message.id,
            role: event.message.role,
            authorId: event.message.author?.id ?? '',
            text: event.message.content,
          },
        }
      : null,
  // Realtime `message.updated` also carries reactions and thread changes: only an edit (a new `editedAt`) is the
  // catalog's event, and a tombstone is `message.deleted`'s.
  'message.updated': (event) =>
    event.type === 'message.updated' && event.message.editedAt !== undefined && event.message.deletedAt === undefined
      ? {
          id: `${event.message.id}@${event.message.editedAt}`,
          createdAt: event.message.editedAt,
          data: {
            conversationId: event.message.conversationId,
            messageId: event.message.id,
            text: event.message.content,
          },
        }
      : null,
  'message.deleted': (event, now) =>
    event.type === 'message.deleted'
      ? {
          id: `${event.messageId}@deleted`,
          createdAt: now,
          data: { conversationId: event.conversationId, messageId: event.messageId },
        }
      : null,
  'conversation.created': (event) =>
    event.type === 'conversation.created'
      ? {
          id: event.conversation.id,
          createdAt: event.conversation.updatedAt,
          data: {
            conversation: { id: event.conversation.id, title: event.conversation.title },
            createdBy: event.createdBy,
          },
        }
      : null,
  'conversation.shared': (event, now) =>
    event.type === 'conversation.shared'
      ? {
          id: `${event.conversationId}@shared@${now}`,
          createdAt: now,
          data: {
            conversation: { id: event.conversationId, title: event.title },
            sharedBy: event.sharedBy,
            audience: event.audience,
          },
        }
      : null,
} as const satisfies FromRealtime;

/** The catalog events a plugin may handle (`plugins: true` in the catalog), each with its realtime source. */
export type PluginEventType = keyof typeof FROM_REALTIME;

const PLUGIN_EVENT_TYPES = Object.keys(FROM_REALTIME) as readonly PluginEventType[];

/** The catalog event a realtime event is (as the envelope a plugin's `onEvent` handler receives), or null. */
export function pluginEventOf(event: ApiEvent, now: IsoTimestamp): EventEnvelope<PluginEventType> | null {
  for (const type of PLUGIN_EVENT_TYPES) {
    const occurrence: Occurrence<PluginEventType> | null = FROM_REALTIME[type](event, now);
    if (occurrence !== null) return { ...occurrence, type, version: eventSpec(type).version };
  }
  return null;
}

/** Whether a plugin receives a catalog event: its manifest lists it and it holds the event's permission. */
export function receivesEvent(manifest: PluginManifest, type: PluginEventType): boolean {
  if (manifest.events?.includes(type) !== true) return false;
  const { pluginPermission } = eventSpec(type);
  return pluginPermission === undefined || manifest.permissions.includes(pluginPermission);
}
