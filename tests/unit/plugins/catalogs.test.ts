/**
 * The shared catalogs every surface reads: the event catalog (versioned; one entry per type, its copy present, its
 * example an envelope's data; a plugin permission each permission list knows), API scopes and plugin permissions
 * (each with its words), and the platform vocabulary built from them.
 */
import { describe, expect, it } from 'vitest';
import {
  API_SCOPE_SPECS,
  API_SCOPES,
  EVENT_CATALOG,
  EVENT_CATALOG_VERSION,
  EVENT_TYPES,
  eventSpec,
  exampleEnvelope,
  type EventType,
  PLUGIN_PERMISSION_SPECS,
  PLUGIN_PERMISSIONS,
} from '../../../src/api/contract/index.ts';
import {
  eventOptionGroups,
  pluginGroups,
  scopeGroups,
  scopeOptionGroups,
} from '../../../src/app/platform/vocabulary.ts';
import { en } from '../../../src/copy/en/index.ts';
import { QUICK_NOTE_MANIFEST } from '../../../src/mocks/integrations.mock.ts';

describe('the event catalog', () => {
  it('one entry per type, each with its words; a dated version', () => {
    expect(new Set(EVENT_TYPES).size).toBe(EVENT_CATALOG.length);
    expect(EVENT_CATALOG_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    for (const entry of EVENT_CATALOG) {
      expect(eventSpec(entry.type)).toBe(entry);
      expect(entry.version).toBeGreaterThanOrEqual(1);
      expect(en.platform.events.types).toHaveProperty(entry.key);
      expect(en.platform.events.groups).toHaveProperty(entry.group);
      if ('pluginPermission' in entry) expect(PLUGIN_PERMISSIONS).toContain(entry.pluginPermission);
    }
  });

  it('every EventType has one entry', () => {
    // A key per EventType: this object does not compile when a payload type is added or removed without it.
    const every: Readonly<Record<EventType, true>> = {
      'message.created': true,
      'message.updated': true,
      'message.deleted': true,
      'conversation.created': true,
      'conversation.shared': true,
      'task.assigned': true,
      'task.completed': true,
      'file.uploaded': true,
      'app.published': true,
      'integration.installed': true,
      'integration.uninstalled': true,
    };
    expect([...EVENT_TYPES].sort()).toEqual(Object.keys(every).sort());
  });

  it('builds a sample envelope of its version', () => {
    expect(exampleEnvelope('file.uploaded', 'evt_1', '2026-10-16T09:30:00Z')).toEqual({
      id: 'evt_1',
      type: 'file.uploaded',
      version: 1,
      createdAt: '2026-10-16T09:30:00Z',
      data: eventSpec('file.uploaded').example,
    });
  });

  it('webhooks may pick every event; plugins only those meant for them', () => {
    const forWebhooks = eventOptionGroups('webhooks').flatMap((group) => group.options.map((option) => option.value));
    expect(forWebhooks).toEqual(EVENT_TYPES);
    const forPlugins = eventOptionGroups('plugins').flatMap((group) => group.options.map((option) => option.value));
    expect(forPlugins).toEqual(EVENT_CATALOG.filter((entry) => entry.plugins).map((entry) => entry.type));
  });
});

describe('scopes and permissions', () => {
  it('every scope and permission has its words', () => {
    expect(API_SCOPE_SPECS.map((spec) => spec.scope)).toEqual(API_SCOPES);
    for (const spec of API_SCOPE_SPECS) expect(en.platform.scopes).toHaveProperty(spec.key);
    for (const permission of PLUGIN_PERMISSIONS) {
      expect(en.platform.permissions).toHaveProperty(PLUGIN_PERMISSION_SPECS[permission].key);
    }
  });

  it('groups scopes as "It can see" / "It can do", and offers each in a picker', () => {
    const groups = scopeGroups(['messages:write', 'profile:read']);
    expect(groups.map((group) => group.scopes.map((scope) => scope.id))).toEqual([
      ['profile:read'],
      ['messages:write'],
    ]);
    expect(groups[1]?.scopes[0]?.sensitive).toBe(true);
    expect(scopeOptionGroups().flatMap((group) => group.options.map((option) => option.value))).toEqual(API_SCOPES);
  });

  it('describes a plugin by what it can do and what it adds', () => {
    const groups = pluginGroups(QUICK_NOTE_MANIFEST);
    expect(groups.map((group) => group.id)).toEqual(['permissions', 'adds']);
    expect(groups[0]?.scopes.map((scope) => scope.id)).toEqual(['storage', 'notify']);
    expect(groups[1]?.scopes.map((scope) => scope.id)).toEqual(['commands', 'panels', 'settingsSections', 'tools']);
  });
});
