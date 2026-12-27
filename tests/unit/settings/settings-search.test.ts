/**
 * The settings search's matcher (src/features/settings/settings-search.ts): case- and accent-insensitive substring
 * matches over groups, sections and their settings' labels, word starts first, at most 20, nothing for a blank or
 * unmatched query.
 */
import { describe, expect, it } from 'vitest';
import type { PlainCopyKey } from '../../../src/copy/index.ts';
import {
  buildSearchIndex,
  foldForSearch,
  SEARCH_LIMIT,
  searchSettings,
} from '../../../src/features/settings/settings-search.ts';

const TEXT: Readonly<Record<string, string>> = {
  'g.general': 'General',
  'g.connections': 'Conexiones',
  's.notifications': 'Notificaciones',
  's.chat': 'Chat',
  'k.sendOnEnter': 'Enviar con Enter',
  'k.desktop': 'Notificaciones del escritorio',
  's.hub': 'Conexión con el hub',
  'k.unlink': 'Desvincular del hub',
};
const key = (name: string) => name as PlainCopyKey;
const text = (name: PlainCopyKey): string => TEXT[name] ?? name;

const index = buildSearchIndex(
  [
    { id: 'general', titleKey: key('g.general') },
    { id: 'connections', titleKey: key('g.connections') },
  ],
  [
    { id: 'chat', group: 'general', titleKey: key('s.chat'), keywords: [key('k.sendOnEnter')] },
    // A keyword equal to its section's title is listed once.
    {
      id: 'notifications',
      group: 'general',
      titleKey: key('s.notifications'),
      keywords: [key('k.desktop'), key('s.notifications')],
    },
    { id: 'hub', group: 'connections', titleKey: key('s.hub'), keywords: [key('k.unlink')] },
  ],
  text,
);

describe('settings search', () => {
  it('folds case and accents', () => {
    expect(foldForSearch('Conexión ÉLAN')).toBe('conexion elan');
  });

  it('indexes each group, section and setting once, in navigation order', () => {
    expect(index.map((entry) => entry.label)).toEqual([
      'General',
      'Chat',
      'Enviar con Enter',
      'Notificaciones',
      'Notificaciones del escritorio',
      'Conexiones',
      'Conexión con el hub',
      'Desvincular del hub',
    ]);
  });

  it('matches without accents or case, word starts first', () => {
    expect(searchSettings(index, 'CONEXION').map((entry) => entry.label)).toEqual([
      'Conexiones',
      'Conexión con el hub',
    ]);
    expect(searchSettings(index, 'hub').map((entry) => [entry.group, entry.section])).toEqual([
      ['connections', 'hub'],
      ['connections', 'hub'],
    ]);
    // A substring inside a word, after the word starts.
    expect(searchSettings(index, 'ficacion').map((entry) => entry.label)).toEqual([
      'Notificaciones',
      'Notificaciones del escritorio',
    ]);
    expect(searchSettings(index, 'escritorio')[0]).toMatchObject({
      group: 'general',
      section: 'notifications',
      sectionTitle: 'Notificaciones',
      groupTitle: 'General',
    });
  });

  it('finds nothing for a blank or unmatched query', () => {
    expect(searchSettings(index, '   ')).toEqual([]);
    expect(searchSettings(index, 'zzz')).toEqual([]);
  });

  it('stops at the limit', () => {
    const many = Array.from({ length: SEARCH_LIMIT + 5 }, () => index[1]).filter((entry) => entry !== undefined);
    expect(searchSettings(many, 'chat')).toHaveLength(SEARCH_LIMIT);
  });
});

describe('plugin sections in the search', () => {
  it('finds a plugin’s section by its own title, in its group, after the group’s own sections', () => {
    const withPlugin = buildSearchIndex(
      [
        { id: 'general', titleKey: key('g.general') },
        { id: 'connections', titleKey: key('g.connections') },
      ],
      [{ id: 'chat', group: 'general', titleKey: key('s.chat'), keywords: [] }],
      text,
      [{ group: 'connections', title: 'Easel sync' }],
    );
    const [hit] = searchSettings(withPlugin, 'easel');
    expect(hit).toMatchObject({ group: 'connections', section: null, label: 'Easel sync', groupTitle: 'Conexiones' });
    expect(withPlugin.map((entry) => entry.label)).toEqual(['General', 'Chat', 'Conexiones', 'Easel sync']);
  });
});
