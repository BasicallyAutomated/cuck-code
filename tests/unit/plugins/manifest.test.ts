/**
 * The plugin manifest validator (src/api/contract/plugin-validate.ts): the sample plugins pass; every rule refuses with
 * a precise path and a stable code — unknown fields, permissions, events and icons; an event without its permission;
 * bad ids and versions; duplicate contributions; a tool schema that is not an object; nothing contributed.
 */
import { describe, expect, it } from 'vitest';
import {
  parsePluginManifest,
  PLUGIN_LIMITS,
  validatePluginManifest,
  type PluginManifest,
} from '../../../src/api/contract/index.ts';
import { QUICK_NOTE_MANIFEST, WORD_COUNT_MANIFEST } from '../../../src/mocks/integrations.mock.ts';

const codes = (value: unknown): readonly string[] => {
  const result = validatePluginManifest(value);
  return result.ok ? [] : result.issues.map((issue) => `${issue.path} ${issue.code}`);
};

const with_ = (patch: Readonly<Record<string, unknown>>): unknown => ({ ...WORD_COUNT_MANIFEST, ...patch });

describe('validatePluginManifest', () => {
  it('accepts the sample plugins', () => {
    expect(validatePluginManifest(WORD_COUNT_MANIFEST)).toEqual({ ok: true, manifest: WORD_COUNT_MANIFEST });
    expect(validatePluginManifest(QUICK_NOTE_MANIFEST).ok).toBe(true);
  });

  it('refuses what it does not know', () => {
    expect(codes(with_({ homepage: 'x' }))).toEqual(['homepage unknown_property']);
    expect(codes(with_({ permissions: ['notify', 'camera'] }))).toEqual(['permissions[1] unknown_permission']);
    expect(codes(with_({ manifestVersion: 2 }))).toEqual(['manifestVersion manifest_version']);
    expect(codes(with_({ contributes: { commands: [{ id: 'go', title: 'Go', icon: 'rocket' }] } }))).toEqual([
      'contributes.commands[0].icon unknown_icon',
    ]);
    expect(codes(with_({ contributes: { widgets: [] } }))).toEqual([
      'contributes.widgets unknown_property',
      'contributes empty',
    ]);
  });

  it('events must be in the catalog, meant for plugins, and come with their permission', () => {
    expect(codes(with_({ events: ['message.exploded'] }))).toEqual(['events[0] unknown_event']);
    expect(codes(with_({ events: ['task.assigned'] }))).toEqual(['events[0] event_not_for_plugins']);
    expect(codes(with_({ events: ['conversation.created'] }))).toEqual(['events[0] missing_permission']);
    expect(codes(with_({ events: ['message.created'] }))).toEqual([]);
  });

  it('checks ids, versions, lengths, duplicates and tool schemas with precise paths', () => {
    expect(codes(with_({ id: 'Word Count', version: 'one' }))).toEqual(['id invalid_id', 'version invalid_version']);
    expect(codes(with_({ name: 'x'.repeat(PLUGIN_LIMITS.name + 1) }))).toEqual(['name too_long']);
    expect(
      codes(
        with_({
          contributes: {
            messageActions: [
              { id: 'a', title: 'A' },
              { id: 'a', title: 'Again', roles: ['robot'] },
            ],
            tools: [{ name: 'AddLine', description: 'x', inputSchema: { type: 'string' } }],
          },
        }),
      ),
    ).toEqual([
      'contributes.messageActions[1].roles[0] wrong_type',
      'contributes.messageActions[1] duplicate',
      'contributes.tools[0].name invalid_id',
      'contributes.tools[0].inputSchema invalid_schema',
    ]);
  });

  it('refuses a manifest that contributes nothing, and reads files', () => {
    expect(codes(with_({ contributes: {} }))).toEqual(['contributes empty']);
    expect(codes(null)).toEqual([' wrong_type']);
    expect(parsePluginManifest('{').ok).toBe(false);
    const fine: PluginManifest = WORD_COUNT_MANIFEST;
    expect(parsePluginManifest(JSON.stringify(fine))).toEqual({ ok: true, manifest: fine });
    const issue = validatePluginManifest(with_({ permissions: ['camera'] }));
    expect(issue.ok ? null : issue.issues[0]?.message).toBe(
      'permissions[0]: "camera" is not a permission; use storage, notify, messages.read, conversations.read, composer.write',
    );
  });
});
