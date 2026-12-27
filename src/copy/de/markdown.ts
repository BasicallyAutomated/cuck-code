/** German: src/copy/en/markdown.ts translated (same keys). */
import type { markdown as source } from '../en/markdown.ts';
import type { Translation } from '../types.ts';

export const markdown = {
  footnoteLabel: 'Fußnoten',
  footnoteBackLabel: 'Zurück zu Verweis {n}',
  footnoteRef: '{n}',
  table: 'Tabelle',
  diagram: 'Diagramm',
  task: {
    done: 'Erledigt:',
    open: 'Nicht erledigt:',
  },
  image: {
    load: 'Bild laden',
    loading: 'Bild wird geladen',
    failed: 'Das Bild konnte nicht geladen werden.',
    retry: 'Erneut versuchen',
    source: 'Bild von {host}',
    untitled: 'Bild ohne Beschreibung',
  },
} as const satisfies Translation<typeof source>;
