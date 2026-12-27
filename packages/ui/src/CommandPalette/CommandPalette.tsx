/**
 * CommandPalette — a modal search over grouped commands: Base UI Dialog (focus trap, Escape, focus return) holding
 * Base UI Autocomplete in `inline` mode (the APG combobox: the field keeps focus, `aria-activedescendant` tracks the
 * highlighted option, Up/Down move it, Enter runs it). The first match is always highlighted, so typing then
 * Enter runs the best match.
 *
 * Filtering is pluggable (`filter`); the default is `matchCommand` (./match.ts). Loading and empty states sit in
 * Base UI's polite status region, so a screen reader hears "Loading results…" and "No matching commands" without
 * the list moving focus. Items in, `onSelect` out: the palette closes itself after a selection.
 */
import { Autocomplete } from '@base-ui/react/autocomplete';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { useId, useMemo, useRef, useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { CommandPaletteGroup, CommandPaletteItem, CommandPaletteProps } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { Kbd } from '../Kbd/Kbd.tsx';
import { Spinner } from '../Spinner/Spinner.tsx';
import { cx } from '../lib/cx.ts';
import { FieldInput } from '../primitives/FieldBase.tsx';
import motion from '../primitives/popup-motion.module.css';
import pressable from '../primitives/pressable.module.css';
import hidden from '../primitives/visually-hidden.module.css';
import { matchCommand } from './match.ts';
import styles from './CommandPalette.module.css';

/** Base UI wants mutable arrays; the props are readonly. */
interface ListGroup extends Omit<CommandPaletteGroup, 'items'> {
  readonly items: CommandPaletteItem[];
}

export function CommandPalette({
  open,
  onOpenChange,
  label,
  groups,
  onSelect,
  placeholder,
  query: queryProp,
  onQueryChange,
  filter = matchCommand,
  loading = false,
  emptyLabel,
  onHighlight,
}: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const instructionsId = useId();
  const [ownQuery, setOwnQuery] = useState('');
  const query = queryProp ?? ownQuery;

  const items = useMemo<ListGroup[]>(
    () => groups.filter((group) => group.items.length > 0).map((group) => ({ ...group, items: [...group.items] })),
    [groups],
  );
  const matches = useMemo(
    () =>
      filter === null
        ? null
        : (item: CommandPaletteItem, typed: string): boolean => {
            const trimmed = typed.trim();
            return trimmed === '' || filter(item, trimmed);
          },
    [filter],
  );

  const setQuery = (next: string): void => {
    if (queryProp === undefined) setOwnQuery(next);
    onQueryChange?.(next);
  };

  const close = (): void => {
    onOpenChange(false);
  };

  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
      onOpenChangeComplete={(next) => {
        // Every opening starts from an empty search (after the exit transition, so the list does not jump).
        if (!next) setQuery('');
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={cx(styles['backdrop'], motion['exit'])} />
        <BaseDialog.Popup
          aria-label={label}
          initialFocus={inputRef}
          data-ui="command-palette"
          className={cx(styles['popup'], motion['scale'], motion['exit'])}
        >
          <Autocomplete.Root
            open
            inline
            items={items}
            filter={matches}
            value={query}
            onValueChange={(next) => {
              setQuery(next);
            }}
            itemToStringValue={(item: CommandPaletteItem) => item.title}
            autoHighlight="always"
            keepHighlight
            onItemHighlighted={(item: CommandPaletteItem | undefined) => {
              onHighlight?.(item ?? null);
            }}
          >
            <div className={styles['search']}>
              <span className={styles['search-icon']}>
                <Icon name="search" size="sm" />
              </span>
              <Autocomplete.Input
                render={
                  <FieldInput
                    ref={inputRef}
                    className={styles['input']}
                    aria-label={label}
                    aria-describedby={instructionsId}
                    placeholder={placeholder ?? t('ui.commandPalette.placeholder')}
                  />
                }
              />
              <IconButton icon="close" label={t('ui.commandPalette.close')} size="sm" tooltip={false} onClick={close} />
            </div>
            <Autocomplete.Status className={styles['status']}>
              {loading ? (
                <>
                  <Spinner size="sm" />
                  <span>{t('ui.commandPalette.loading')}</span>
                </>
              ) : null}
            </Autocomplete.Status>
            <Autocomplete.Empty className={styles['empty']}>
              {loading ? null : (emptyLabel ?? t('ui.commandPalette.empty'))}
            </Autocomplete.Empty>
            <Autocomplete.List className={styles['list']}>
              {(group: ListGroup) => (
                <Autocomplete.Group key={group.id} items={group.items} className={styles['group']}>
                  <Autocomplete.GroupLabel className={styles['group-label']}>{group.label}</Autocomplete.GroupLabel>
                  <Autocomplete.Collection>
                    {(item: CommandPaletteItem) => (
                      <Autocomplete.Item
                        key={item.id}
                        value={item}
                        disabled={item.disabled === true}
                        data-ui="listbox-option"
                        className={cx(pressable['pressable'], pressable['item'], styles['item'])}
                        onClick={() => {
                          onSelect(item);
                          close();
                        }}
                      >
                        <span className={styles['item-icon']}>
                          {item.icon !== undefined ? <Icon name={item.icon} size="sm" /> : null}
                        </span>
                        <span className={styles['item-text']}>
                          <span className={styles['item-title']}>{item.title}</span>
                          {item.hint !== undefined ? <span className={styles['item-hint']}>{item.hint}</span> : null}
                        </span>
                        {item.shortcut !== undefined ? <Kbd chord={item.shortcut} /> : null}
                      </Autocomplete.Item>
                    )}
                  </Autocomplete.Collection>
                </Autocomplete.Group>
              )}
            </Autocomplete.List>
          </Autocomplete.Root>
          <div className={styles['footer']} aria-hidden="true">
            <span className={styles['hint']}>
              <Kbd chord="ArrowUp" />
              <Kbd chord="ArrowDown" />
              {t('ui.commandPalette.move')}
            </span>
            <span className={styles['hint']}>
              <Kbd chord="Enter" />
              {t('ui.commandPalette.run')}
            </span>
            <span className={styles['hint']}>
              <Kbd chord="Escape" />
              {t('ui.commandPalette.close')}
            </span>
          </div>
          <span id={instructionsId} className={hidden['visually-hidden']}>
            {t('ui.commandPalette.instructions')}
          </span>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
