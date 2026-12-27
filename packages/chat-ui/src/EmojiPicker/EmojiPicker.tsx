/**
 * EmojiPicker — pick one emoji (props and when to use it: ../../types.ts).
 *
 *  - The names and keywords load on demand (`loadEmojiCatalog()`, a lazy chunk): a spinner until then.
 *  - The search field filters by name and keyword; the result count is announced. ArrowDown moves into the grid.
 *  - Without a query, the categories are Base UI Tabs (APG tabs: arrow keys, automatic activation); "Recently
 *    used" comes first when the app passes `recent`.
 *  - The emoji form an APG grid (EmojiGrid): one tab stop, arrow keys, Home/End, Ctrl+Home/End, Enter or Space to
 *    pick. Its column count follows the space it has, so it reflows at 200% text and on narrow screens.
 *  - A quiet line under the grid shows the highlighted emoji large with its name (decorative: the cell is named).
 */
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { loadEmojiCatalog, type EmojiCatalog, type EmojiCategoryId, type EmojiEntry } from './emoji-catalog.ts';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import { LOCALE } from '@cuckcode/ui/internal/strings/locale.ts';
import type { EmojiPickerProps } from '@cuckcode/ui/internal/types.ts';
import { useAnnounce } from '@cuckcode/ui/internal/Announcer/useAnnounce.ts';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { FieldBase, FieldInput } from '@cuckcode/ui/internal/primitives/FieldBase.tsx';
import { Spinner } from '@cuckcode/ui/internal/Spinner/Spinner.tsx';
import field from '@cuckcode/ui/internal/TextField/TextField.module.css';
import { formatCount, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import { EmojiGrid, type EmojiGridHandle } from './EmojiGrid.tsx';
import styles from './EmojiPicker.module.css';

type TabId = EmojiCategoryId | 'recent';

type CatalogState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly catalog: EmojiCatalog };

function useEmojiCatalog(): CatalogState {
  const [state, setState] = useState<CatalogState>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    loadEmojiCatalog().then(
      (catalog) => {
        if (live) setState({ status: 'ready', catalog });
      },
      () => {
        if (live) setState({ status: 'error' });
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/** Every entry whose name or keywords contain each word of the query. */
function search(catalog: EmojiCatalog, query: string): EmojiEntry[] {
  const words = query.toLocaleLowerCase(LOCALE).split(/\s+/).filter(Boolean);
  const results: EmojiEntry[] = [];
  for (const { entries } of catalog.categories) {
    for (const entry of entries) {
      if (words.every((word) => entry.terms.includes(word))) results.push(entry);
    }
  }
  return results;
}

export function EmojiPicker({ onSelect, recent = [], autoFocus = false }: EmojiPickerProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const state = useEmojiCatalog();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<TabId | null>(null);
  const [active, setActive] = useState<EmojiEntry | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<EmojiGridHandle>(null);
  const catalog = state.status === 'ready' ? state.catalog : null;

  useEffect(() => {
    if (autoFocus) searchRef.current?.focus();
  }, [autoFocus]);

  const recentEntries = useMemo(
    () =>
      catalog === null
        ? []
        : recent.flatMap((emoji) => {
            const entry = catalog.byEmoji.get(emoji);
            return entry === undefined ? [] : [entry];
          }),
    [catalog, recent],
  );
  const trimmed = query.trim();
  const results = useMemo(
    () => (catalog === null || trimmed === '' ? null : search(catalog, trimmed)),
    [catalog, trimmed],
  );

  // The count, when it changes (not on every keystroke that leaves it the same).
  const resultCount = results?.length ?? null;
  useEffect(() => {
    if (resultCount === null) return;
    announce(
      resultCount === 0
        ? t('ui.chat.emoji.empty')
        : pluralForm(resultCount) === 'one'
          ? t('ui.chat.emoji.results.one', { count: formatCount(resultCount) })
          : t('ui.chat.emoji.results.other', { count: formatCount(resultCount) }),
    );
  }, [resultCount, announce, t]);

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      gridRef.current?.focus();
    }
  };

  const tabs: { readonly id: TabId; readonly label: CopyText; readonly entries: readonly EmojiEntry[] }[] =
    catalog === null
      ? []
      : [
          ...(recentEntries.length > 0
            ? [{ id: 'recent' as const, label: t('ui.chat.emoji.categories.recent'), entries: recentEntries }]
            : []),
          ...catalog.categories.map(({ id, entries }) => ({
            id,
            label: t(`ui.chat.emoji.categories.${id}`),
            entries,
          })),
        ];
  const currentTab = tabs.find((candidate) => candidate.id === tab) ?? tabs[0];

  const grid = (entries: readonly EmojiEntry[], label: CopyText, key: string) => (
    <EmojiGrid
      key={key}
      ref={gridRef}
      entries={entries}
      label={label}
      onSelect={onSelect}
      onActiveChange={setActive}
      onExitStart={() => searchRef.current?.focus()}
    />
  );

  return (
    <div className={styles['picker']} data-ui="emoji-picker">
      {/* TextField's look, with the key handling it does not offer: ArrowDown moves into the grid. */}
      <FieldBase data-ui="text-field" label={t('ui.chat.emoji.search')} hideLabel>
        {(control) => (
          <FieldInput
            {...control}
            ref={searchRef}
            type="search"
            value={query}
            placeholder={t('ui.chat.emoji.placeholder')}
            className={field['input']}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            onKeyDown={onSearchKeyDown}
          />
        )}
      </FieldBase>
      {state.status === 'loading' ? (
        <div className={styles['status']}>
          <Spinner size="sm" label={t('ui.chat.emoji.loading')} />
        </div>
      ) : state.status === 'error' ? (
        <p className={styles['status']}>{t('ui.chat.emoji.failed')}</p>
      ) : results !== null ? (
        results.length === 0 ? (
          <p className={styles['status']}>{t('ui.chat.emoji.empty')}</p>
        ) : (
          grid(results, t('ui.chat.emoji.label'), `search:${trimmed}`)
        )
      ) : currentTab === undefined ? null : (
        <BaseTabs.Root
          value={currentTab.id}
          onValueChange={(next: TabId) => {
            setTab(next);
          }}
          className={styles['tabs']}
        >
          <BaseTabs.List aria-label={t('ui.chat.emoji.label')} activateOnFocus className={styles['tab-list']}>
            {tabs.map(({ id, label, entries }) => (
              <BaseTabs.Tab
                key={id}
                value={id}
                aria-label={label}
                render={<Pressable appearance="tab" data-ui="tab" className={styles['tab']} />}
              >
                <span aria-hidden="true">{entries[0]?.emoji}</span>
              </BaseTabs.Tab>
            ))}
          </BaseTabs.List>
          <BaseTabs.Panel value={currentTab.id} className={styles['panel']} tabIndex={-1}>
            <p className={styles['category']} aria-hidden="true">
              {currentTab.label}
            </p>
            {grid(currentTab.entries, currentTab.label, currentTab.id)}
          </BaseTabs.Panel>
        </BaseTabs.Root>
      )}
      <p className={styles['preview']} aria-hidden="true">
        {active === null ? null : (
          <>
            <span className={styles['preview-emoji']}>{active.emoji}</span>
            <span className={styles['preview-name']}>{active.name}</span>
          </>
        )}
      </p>
    </div>
  );
}
