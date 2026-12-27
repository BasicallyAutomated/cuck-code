/**
 * TagInput — chips plus a text input in one field-shaped box. Enter or a comma adds the typed value (a pasted
 * "a, b, c" adds all three), Backspace in the empty input removes the last chip, and each chip's × removes it.
 * Every add and removal is announced politely; a refused value (a duplicate, or past `max`) is announced and
 * stays in the input. After a removal focus returns to the input, so it never drops to the page.
 *
 * Optional, by props: `split` (how text breaks into values: a recipient field splits addresses), `validate` (an
 * invalid value stays as a marked chip), `formatValue` (what a chip shows) and `suggestions` (an inline completion
 * list under the field, SuggestionPopup + useSuggestionList: the input keeps focus).
 */
import { useRef, useState, type KeyboardEvent } from 'react';
import { t } from '../adapters/strings.ts';
import type { TagInputProps } from '../types.ts';
import { useAnnounce } from '../Announcer/useAnnounce.ts';
import { SuggestionPopup } from '../Chat/SuggestionPopup/SuggestionPopup.tsx';
import { useSuggestionList } from '../Chat/SuggestionPopup/suggestion.ts';
import { Chip } from '../Chip/Chip.tsx';
import { Text } from '../Text/Text.tsx';
import { formatCount, pluralForm } from '../lib/count.ts';
import { cx } from '../lib/cx.ts';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import styles from './TagInput.module.css';

const SEPARATOR = ',';
const splitAtCommas = (text: string): readonly string[] => text.split(SEPARATOR);

export function TagInput({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
  placeholder,
  max,
  split = splitAtCommas,
  validate,
  formatValue,
  suggestions,
  onQueryChange,
  suggestionsLoading = false,
  suggestionsLabel,
}: TagInputProps) {
  const [draft, setDraft] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const announce = useAnnounce();

  /** Adds the values that fit; returns what is left over (refused values stay in the input). */
  const add = (candidates: readonly string[]): string => {
    const next = [...value];
    let leftover = '';
    for (const candidate of candidates.map((text) => text.trim()).filter((text) => text !== '')) {
      if (next.includes(candidate)) {
        announce(t('ui.tagInput.duplicate', { label: candidate }));
        leftover = candidate;
      } else if (max !== undefined && next.length >= max) {
        announce(t(`ui.tagInput.full.${pluralForm(max)}`, { count: formatCount(max) }));
        leftover = candidate;
      } else {
        next.push(candidate);
        const reason = validate?.(candidate) ?? null;
        announce(
          reason === null
            ? t('ui.tagInput.added', { label: candidate })
            : t('ui.tagInput.addedInvalid', { label: candidate, reason }),
        );
      }
    }
    if (next.length !== value.length) onChange(next);
    return leftover;
  };

  const remove = (tag: string): void => {
    onChange(value.filter((candidate) => candidate !== tag));
    announce(t('ui.tagInput.removed', { label: tag }));
    inputRef.current?.focus();
  };

  const options = suggestions ?? [];
  const open = suggestions !== undefined && suggesting && draft.trim() !== '';
  const suggestionList = useSuggestionList({
    open,
    count: options.length,
    resetKey: suggestions,
    onSelect: (index) => {
      const option = options[index];
      if (option === undefined) return;
      add([option.value]);
      setDraft('');
      setSuggesting(false);
      onQueryChange?.('');
    },
    onClose: () => {
      setSuggesting(false);
    },
  });

  const type = (text: string): void => {
    setSuggesting(true);
    const parts = split(text);
    if (parts.length > 1) {
      const rest = parts.at(-1) ?? '';
      const leftover = add(parts.slice(0, -1));
      const next = leftover === '' ? rest.trimStart() : leftover;
      setDraft(next);
      onQueryChange?.(next);
    } else {
      setDraft(text);
      onQueryChange?.(text);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (suggestionList.onKeyDown(event)) return;
    if (event.key === 'Enter' && draft.trim() !== '') {
      // Enter adds the value instead of submitting the form; with nothing typed it submits as usual.
      event.preventDefault();
      setDraft(add(split(draft)));
      setSuggesting(false);
    } else if (event.key === 'Backspace' && draft === '' && value.length > 0) {
      const last = value.at(-1);
      if (last !== undefined) remove(last);
    }
  };

  return (
    <FieldBase
      data-ui="tag-input"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {(control) => (
        <div
          ref={boxRef}
          className={cx(styles['box'], control['aria-invalid'] && styles['invalid'])}
          data-disabled={disabled}
        >
          {value.length > 0 ? (
            <ul className={styles['chips']} aria-label={t('ui.tagInput.list')}>
              {value.map((tag) => {
                const shown = formatValue?.(tag);
                const reason = validate?.(tag) ?? null;
                return (
                  <li key={tag} className={styles['item']}>
                    <Chip
                      label={shown?.label ?? tag}
                      {...(shown?.detail === undefined ? {} : { detail: shown.detail })}
                      {...(reason === null ? {} : { invalid: reason })}
                      removeLabel={t('ui.chip.remove', { label: shown?.label ?? tag })}
                      disabled={disabled === true}
                      onRemove={() => {
                        remove(tag);
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          ) : null}
          <FieldInput
            {...control}
            {...suggestionList.fieldProps}
            // The chips are the value; the browser must not offer the input's own history over them.
            autoComplete="off"
            ref={inputRef}
            value={draft}
            placeholder={value.length === 0 ? placeholder : undefined}
            enterKeyHint="enter"
            className={styles['input']}
            onChange={(event) => {
              type(event.target.value);
            }}
            onKeyDown={onKeyDown}
          />
          {suggestions === undefined ? null : (
            <SuggestionPopup
              open={open}
              listId={suggestionList.listId}
              activeIndex={suggestionList.activeIndex}
              label={suggestionsLabel ?? t('ui.tagInput.suggestions')}
              options={options.map((option) => ({
                id: option.value,
                content: (
                  <span className={styles['option']}>
                    <span>{option.label}</span>
                    {option.detail === undefined ? null : (
                      <Text size="xs" tone="muted">
                        {option.detail}
                      </Text>
                    )}
                  </span>
                ),
              }))}
              onSelect={(index) => {
                const option = options[index];
                if (option === undefined) return;
                add([option.value]);
                setDraft('');
                setSuggesting(false);
                onQueryChange?.('');
                inputRef.current?.focus();
              }}
              onClose={() => {
                setSuggesting(false);
              }}
              anchor={boxRef}
              emptyText={t('ui.tagInput.noSuggestions')}
              loading={suggestionsLoading}
              loadingText={t('ui.tagInput.loadingSuggestions')}
              countText={(count) =>
                t(`ui.tagInput.suggestionCount.${pluralForm(count)}`, { count: formatCount(count) })
              }
            />
          )}
        </div>
      )}
    </FieldBase>
  );
}
