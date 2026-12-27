/**
 * The extension-point registry: every contribution of every loaded plugin, derived from the manifests alone, keyed by
 * plugin, in plugin then manifest order — the plugin twin of the feature manifests' derivation.
 */
import { describe, expect, it } from 'vitest';
import { PLUGIN_ICONS } from '../../../src/api/contract/index.ts';
import { deriveExtensions, PLUGIN_ICON_NAMES, qualifiedToolName } from '../../../src/app/plugins/index.ts';
import { ICON_NAMES } from '@cuckcode/ui/internal/Icon/names.ts';
import { QUICK_NOTE_MANIFEST, WORD_COUNT_MANIFEST } from '../../../src/mocks/integrations.mock.ts';

describe('deriveExtensions', () => {
  const registry = deriveExtensions([
    { id: WORD_COUNT_MANIFEST.id, manifest: WORD_COUNT_MANIFEST, origin: 'installed' },
    { id: QUICK_NOTE_MANIFEST.id, manifest: QUICK_NOTE_MANIFEST, origin: 'dev' },
  ]);

  it('derives each extension point from the manifests, keyed by plugin', () => {
    expect(registry.messageActions).toEqual([
      {
        key: 'sample.word-count:count-words',
        pluginId: 'sample.word-count',
        pluginName: 'Word count',
        id: 'count-words',
        title: 'Count words',
        icon: 'wordCount',
        roles: ['user', 'assistant'],
      },
    ]);
    expect(registry.commands.map((entry) => entry.key)).toEqual(['sample.quick-note:open-note']);
    expect(registry.panels.map((entry) => [entry.key, entry.icon])).toEqual([['sample.quick-note:note', 'note']]);
    expect(registry.settingsSections.map((entry) => entry.key)).toEqual(['sample.quick-note:note-settings']);
    expect(registry.tools).toEqual([
      expect.objectContaining({
        key: 'sample.quick-note:append_note',
        qualifiedName: 'sample_quick_note__append_note',
        description: QUICK_NOTE_MANIFEST.contributes.tools?.[0]?.description,
      }),
    ]);
  });

  it('nothing loaded, nothing contributed', () => {
    expect(deriveExtensions([])).toEqual({
      commands: [],
      panels: [],
      messageActions: [],
      settingsSections: [],
      tools: [],
    });
  });

  it('every icon a manifest may name maps to an app icon', () => {
    for (const icon of PLUGIN_ICONS) expect(ICON_NAMES).toContain(PLUGIN_ICON_NAMES[icon]);
    expect(qualifiedToolName('acme.notes-pro', 'add_line')).toBe('acme_notes_pro__add_line');
  });
});
