/**
 * Catalog events for plugins (src/app/plugins/events.ts, forwarded by PluginHost): every event of the catalog that
 * plugins may handle comes from a realtime event, as an envelope with the catalog's version; other realtime traffic
 * (typing, a reaction-only update, a tombstone) is not an event; a plugin receives an event only when its manifest
 * lists it AND it holds the event's permission; the host forwards each event once to exactly those plugins.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EVENT_CATALOG,
  type ApiEvent,
  type ConversationSummary,
  type Message,
  type PluginManifest,
  type RealtimeEvent,
} from '../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { pluginEventOf, receivesEvent, type PluginEventType } from '../../../src/app/plugins/events.ts';
import { addDevPlugin } from '../../../src/app/plugins/index.ts';
import { PluginHost } from '../../../src/app/plugins/PluginHost.tsx';
import { resetPluginStore } from '../../../src/app/plugins/store.ts';
import { toSummary } from '../../../src/mocks/chat.mock.ts';
import { WORD_COUNT_MANIFEST } from '../../../src/mocks/integrations.mock.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

const invoked = vi.hoisted(() => [] as { pluginId: string; point: string; id: string; payload: unknown }[]);

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { plugins: { runtime: true } }),
);

vi.mock('../../../src/app/plugins/run.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/plugins/run.ts')>()),
  invokePlugin: (pluginId: string, point: string, id: string, payload: unknown) => {
    invoked.push({ pluginId, point, id, payload });
    return Promise.resolve(undefined);
  },
}));

const handles: ApiClientHandle[] = [];

afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
  resetPluginStore();
  invoked.splice(0);
});

const NOW = '2026-10-20T09:00:00.000Z';

const message: Message = {
  id: 'msg-1',
  conversationId: 'conv-1',
  role: 'user',
  content: 'Hello there',
  status: 'complete',
  position: 0,
  createdAt: '2026-10-20T08:00:00.000Z',
  author: { kind: 'user', id: 'person-sam' },
};

const conversation: ConversationSummary = toSummary({
  id: 'conv-2',
  kind: 'group',
  title: 'Launch plan',
  preview: '',
  updatedAt: '2026-10-20T08:30:00.000Z',
  createdAt: '2026-10-20T08:30:00.000Z',
  messageCount: 0,
  participants: [],
  unreadCount: 0,
  pinned: false,
  lastReadMessageId: null,
});

/** The realtime event each plugin event comes from (a new plugin event in the catalog fails the coverage test). */
const SOURCES: Readonly<Record<PluginEventType, RealtimeEvent>> = {
  'message.created': { type: 'message.created', message },
  'message.updated': { type: 'message.updated', message: { ...message, content: 'Hi', editedAt: NOW } },
  'message.deleted': { type: 'message.deleted', conversationId: 'conv-1', messageId: 'msg-1' },
  'conversation.created': { type: 'conversation.created', conversation, createdBy: 'person-sam' },
  'conversation.shared': {
    type: 'conversation.shared',
    conversationId: 'conv-2',
    title: 'Launch plan',
    sharedBy: 'person-sam',
    audience: 'link',
  },
};

const manifest = (id: string, overrides: Partial<PluginManifest>): PluginManifest => ({
  ...WORD_COUNT_MANIFEST,
  id,
  permissions: [],
  contributes: {},
  ...overrides,
});

describe('catalog events from realtime', () => {
  it('every event plugins may handle has a realtime source, with its catalog version', () => {
    const forPlugins = EVENT_CATALOG.filter((spec) => spec.plugins).map((spec) => spec.type);
    expect(Object.keys(SOURCES).sort()).toEqual([...forPlugins].sort());
    for (const spec of EVENT_CATALOG.filter((entry) => entry.plugins)) {
      const envelope = pluginEventOf(SOURCES[spec.type as PluginEventType], NOW);
      expect(envelope, spec.type).toMatchObject({ type: spec.type, version: spec.version });
      // The payload has exactly the catalog example's fields.
      expect(Object.keys(envelope?.data ?? {}).sort(), spec.type).toEqual(Object.keys(spec.example).sort());
    }
  });

  it('carries the event’s data', () => {
    expect(pluginEventOf(SOURCES['message.created'], NOW)).toEqual({
      id: 'msg-1',
      type: 'message.created',
      version: 1,
      createdAt: message.createdAt,
      data: { conversationId: 'conv-1', messageId: 'msg-1', role: 'user', authorId: 'person-sam', text: 'Hello there' },
    });
    expect(pluginEventOf(SOURCES['conversation.shared'], NOW)?.data).toEqual({
      conversation: { id: 'conv-2', title: 'Launch plan' },
      sharedBy: 'person-sam',
      audience: 'link',
    });
  });

  it('other realtime traffic is no event: typing, a reaction-only update, a tombstone', () => {
    const others: ApiEvent[] = [
      { type: 'typing', conversationId: 'conv-1', personId: 'person-sam', typing: true },
      { type: 'conversation.updated', conversation },
      { type: 'message.updated', message: { ...message, reactions: [] } },
      { type: 'message.updated', message: { ...message, editedAt: NOW, deletedAt: NOW } },
      { type: 'realtime.status', status: 'open' },
    ];
    for (const event of others) expect(pluginEventOf(event, NOW), event.type).toBeNull();
  });

  it('a plugin receives an event it lists and holds the permission of, and no other', () => {
    const reader = manifest('a', { permissions: ['messages.read'], events: ['message.created'] });
    expect(receivesEvent(reader, 'message.created')).toBe(true);
    expect(receivesEvent(reader, 'message.deleted')).toBe(false);
    // Listed without the permission (a manifest that skipped validation): refused all the same.
    const unpermitted = manifest('b', { permissions: [], events: ['message.created', 'conversation.created'] });
    expect(receivesEvent(unpermitted, 'message.created')).toBe(false);
    expect(receivesEvent(unpermitted, 'conversation.created')).toBe(false);
  });
});

describe('the plugin host forwards events', () => {
  it('sends each event once, to the plugins that list it and hold its permission', async () => {
    const handle = createInProcessApiClient({
      scenario: { global: 'empty', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(handle);
    const listeners: ((event: ApiEvent) => void)[] = [];
    vi.spyOn(handle.client, 'subscribe').mockImplementation((listener) => {
      listeners.push(listener);
      return () => undefined;
    });
    act(() => {
      addDevPlugin({
        plugin: {
          id: 'dev.all',
          origin: 'dev',
          manifest: manifest('dev.all', {
            permissions: ['messages.read', 'conversations.read'],
            events: [
              'message.created',
              'message.updated',
              'message.deleted',
              'conversation.created',
              'conversation.shared',
            ],
          }),
        },
        source: '',
      });
      addDevPlugin({
        plugin: {
          id: 'dev.messages',
          origin: 'dev',
          manifest: manifest('dev.messages', {
            permissions: ['messages.read'],
            events: ['message.deleted', 'conversation.created'],
          }),
        },
        source: '',
      });
    });
    const services = createTestServices({ api: handle.client, apiHandle: handle });
    render(
      <TestProviders services={services}>
        <PluginHost />
      </TestProviders>,
    );
    await waitFor(() => {
      expect(listeners.length).toBeGreaterThan(0);
    });
    const emit = (event: ApiEvent): void => {
      act(() => {
        for (const listener of listeners) listener(event);
      });
    };
    for (const event of Object.values(SOURCES)) emit(event);
    // A repeat of the same event (a replay) is not forwarded again; typing is not an event.
    emit(SOURCES['message.created']);
    emit({ type: 'typing', conversationId: 'conv-1', personId: 'person-sam', typing: true });

    const by = (pluginId: string) =>
      invoked.filter((call) => call.pluginId === pluginId).map((call) => `${call.point}:${call.id}`);
    expect(by('dev.all')).toEqual([
      'event:message.created',
      'event:message.updated',
      'event:message.deleted',
      'event:conversation.created',
      'event:conversation.shared',
    ]);
    // `conversation.created` needs `conversations.read`, which this one does not hold.
    expect(by('dev.messages')).toEqual(['event:message.deleted']);
    expect(invoked.find((call) => call.id === 'conversation.shared')?.payload).toMatchObject({
      type: 'conversation.shared',
      data: { conversation: { id: 'conv-2', title: 'Launch plan' }, audience: 'link' },
    });
  });
});
