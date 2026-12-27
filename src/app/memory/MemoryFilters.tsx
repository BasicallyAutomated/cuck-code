/**
 * The filters above a memory list (every mode of `MemoryNotes`): the note's words, its kind, and (the Memory module's
 * full list) where it applies (about the person, a project, a machine, or the whole app). The words are typed here
 * and handed on once typing pauses (`SEARCH_SETTLE_MS`; clearing the box is immediate), so a keystroke re-renders
 * this bar alone and a word costs one request, not one per letter. The other values live in the list's state.
 */
import { memo, useEffect, useState } from 'react';
import type { SharedMemoryAnchorKind, SharedMemoryKind } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { FilterBar } from '@cuckcode/ui';

const MEMORY_KINDS: readonly SharedMemoryKind[] = ['fact', 'preference', 'procedure', 'tool'];
const MEMORY_ANCHORS: readonly SharedMemoryAnchorKind[] = ['person', 'project', 'organization', 'machine'];
const ANY = 'any';
/** How long typing must pause before the words go to the list. */
export const SEARCH_SETTLE_MS = 250;

export interface MemoryFiltersProps {
  /** The words the list searches for now (the box starts with them). */
  readonly text: string;
  readonly kind: SharedMemoryKind | undefined;
  readonly anchor: SharedMemoryAnchorKind | undefined;
  /** The settled words: once typing pauses, or at once when the box is cleared. */
  readonly onText: (value: string) => void;
  readonly onKind: (value: SharedMemoryKind | undefined) => void;
  /** Absent: no "where it applies" filter (My memories and a project's notes are about one place already). */
  readonly onAnchor?: (value: SharedMemoryAnchorKind | undefined) => void;
}

export const MemoryFilters = memo(function MemoryFilters({
  text,
  kind,
  anchor,
  onText,
  onKind,
  onAnchor,
}: MemoryFiltersProps) {
  const t = useCopy();
  const [draft, setDraft] = useState(text);
  useEffect(() => {
    if (draft === text) return undefined;
    if (draft.trim() === '') {
      onText('');
      return undefined;
    }
    const timer = setTimeout(() => {
      onText(draft);
    }, SEARCH_SETTLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, text, onText]);
  return (
    <FilterBar
      label={t('memory.notes.filters')}
      filters={[
        {
          kind: 'search',
          id: 'q',
          label: t('memory.notes.search'),
          placeholder: t('memory.notes.searchPlaceholder'),
          value: draft,
          onChange: setDraft,
        },
        {
          kind: 'select',
          id: 'kind',
          label: t('memory.notes.kind'),
          value: kind ?? ANY,
          options: [
            { value: ANY, label: t('memory.notes.anyKind') },
            ...MEMORY_KINDS.map((k) => ({ value: k, label: t(`memory.notes.kinds.${k}`) })),
          ],
          onChange: (value: string) => {
            onKind(MEMORY_KINDS.find((k) => k === value));
          },
        },
        ...(onAnchor === undefined
          ? []
          : [
              {
                kind: 'select' as const,
                id: 'anchor',
                label: t('memory.notes.anchor'),
                value: anchor ?? ANY,
                options: [
                  { value: ANY, label: t('memory.notes.anyAnchor') },
                  ...MEMORY_ANCHORS.map((a) => ({ value: a, label: t(`memory.notes.anchors.${a}`) })),
                ],
                onChange: (value: string) => {
                  onAnchor(MEMORY_ANCHORS.find((a) => a === value));
                },
              },
            ]),
      ]}
    />
  );
});
