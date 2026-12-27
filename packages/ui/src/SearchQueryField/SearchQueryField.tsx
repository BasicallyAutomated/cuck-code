/**
 * SearchQueryField — a search box that understands operators (SearchQueryFieldProps). The text is parsed with the
 * shared grammar (`parseSearchQuery` over `operators`) on every change: each operator shows as a removable Chip
 * under the field (named by its hint's words, marked with the parser's issue when its value is wrong), and removing
 * one cuts exactly its text. While typing at the end, the last word is completed from the hints' operator names, or,
 * after `name:`, from an enum's values (SuggestionPopup + useSuggestionList: the field keeps focus). Enter searches,
 * Escape clears. A `role="search"` landmark named by `label`.
 */
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { parseSearchQuery, type SearchOperatorToken } from '../contract/search-query.ts';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { SearchQueryFieldProps } from '../types.ts';
import { SuggestionPopup } from '../Chat/SuggestionPopup/SuggestionPopup.tsx';
import { useSuggestionList } from '../Chat/SuggestionPopup/suggestion.ts';
import { Chip } from '../Chip/Chip.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { formatCount, pluralForm } from '../lib/count.ts';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import styles from './SearchQueryField.module.css';

interface Suggestion {
  readonly id: string;
  /** The text that replaces the last word. */
  readonly insert: string;
  readonly label: string;
  readonly detail?: CopyText;
}

/** The word being typed: the text after the last space (when the caret is at the end). */
const lastWord = (text: string): string => /(\S*)$/u.exec(text)?.[1] ?? '';

export function SearchQueryField({
  label,
  value,
  onChange,
  onSubmit,
  operators,
  hints = [],
  placeholder,
  trailing,
  ref,
}: SearchQueryFieldProps) {
  const [suggesting, setSuggesting] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => parseSearchQuery(value, operators), [value, operators]);
  const hintFor = (name: string): CopyText | undefined => hints.find((hint) => hint.name === name)?.label;

  const suggestions = useMemo((): Suggestion[] => {
    const word = lastWord(value);
    const negated = word.startsWith('-') ? '-' : '';
    const bare = negated === '' ? word : word.slice(1);
    if (bare === '') return [];
    const colon = bare.indexOf(':');
    if (colon < 0) {
      const typed = bare.toLowerCase();
      return hints
        .filter((hint) => hint.name.startsWith(typed) && operators[hint.name] !== undefined)
        .map((hint) => ({
          id: hint.name,
          insert: `${negated}${hint.name}:`,
          label: `${hint.name}:`,
          detail: hint.label,
        }));
    }
    const name = bare.slice(0, colon).toLowerCase();
    const typed = bare.slice(colon + 1).toLowerCase();
    const spec = operators[name];
    if (spec?.kind !== 'enum') return [];
    return (spec.values ?? [])
      .filter((option) => option.startsWith(typed) && option !== typed)
      .map((option) => ({
        id: `${name}:${option}`,
        insert: `${negated}${name}:${option} `,
        label: `${name}:${option}`,
      }));
  }, [value, hints, operators]);

  const open = suggesting && suggestions.length > 0;
  const choose = (index: number): void => {
    const suggestion = suggestions[index];
    if (suggestion === undefined) return;
    const word = lastWord(value);
    onChange(`${value.slice(0, value.length - word.length)}${suggestion.insert}`);
    setSuggesting(suggestion.insert.endsWith(':'));
  };
  const list = useSuggestionList({
    open,
    count: suggestions.length,
    resetKey: suggestions,
    onSelect: choose,
    onClose: () => {
      setSuggesting(false);
    },
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (list.onKeyDown(event)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      setSuggesting(false);
      onSubmit(value);
    } else if (event.key === 'Escape' && value !== '') {
      event.preventDefault();
      onChange('');
    }
  };

  const remove = (token: SearchOperatorToken): void => {
    const next = `${value.slice(0, token.start)}${value.slice(token.end)}`.replace(/\s{2,}/gu, ' ').trim();
    onChange(next);
    onSubmit(next);
  };

  const chips = parsed.tokens.filter((token): token is SearchOperatorToken => token.kind === 'operator');
  const issueFor = (token: SearchOperatorToken): CopyText | undefined => {
    const issue = parsed.issues.find((candidate) => candidate.start === token.start);
    return issue === undefined ? undefined : t(`ui.searchQuery.issues.${issue.code}`);
  };

  return (
    <div className={styles['search']} role="search" aria-label={label} data-ui="search-query-field">
      <FieldBase data-ui="search-query-input" label={label} hideLabel>
        {(control) => (
          <div ref={boxRef} className={styles['box']}>
            <span className={styles['icon']}>
              <Icon name="search" size="sm" />
            </span>
            <FieldInput
              {...control}
              {...list.fieldProps}
              ref={ref}
              type="search"
              autoComplete="off"
              enterKeyHint="search"
              value={value}
              placeholder={placeholder}
              className={styles['input']}
              onChange={(event) => {
                onChange(event.target.value);
                setSuggesting(true);
              }}
              onKeyDown={onKeyDown}
            />
            {trailing === undefined ? null : <span className={styles['trailing']}>{trailing}</span>}
            <SuggestionPopup
              open={open}
              listId={list.listId}
              activeIndex={list.activeIndex}
              label={t('ui.searchQuery.suggestions')}
              options={suggestions.map((suggestion) => ({
                id: suggestion.id,
                content: (
                  <span className={styles['option']}>
                    <span className={styles['operator']}>{suggestion.label}</span>
                    {suggestion.detail === undefined ? null : (
                      <span className={styles['detail']}>{suggestion.detail}</span>
                    )}
                  </span>
                ),
              }))}
              onSelect={choose}
              onClose={() => {
                setSuggesting(false);
              }}
              anchor={boxRef}
              emptyText={t('ui.searchQuery.noSuggestions')}
              countText={(count) =>
                t(`ui.searchQuery.suggestionCount.${pluralForm(count)}`, { count: formatCount(count) })
              }
            />
          </div>
        )}
      </FieldBase>
      {chips.length === 0 ? null : (
        <ul className={styles['chips']} aria-label={t('ui.searchQuery.filters')}>
          {chips.map((token) => {
            const words = hintFor(token.name) ?? token.name;
            const shown = t(token.negated ? 'ui.searchQuery.notChip' : 'ui.searchQuery.chip', {
              name: words,
              value: token.value,
            });
            const issue = issueFor(token);
            return (
              <li key={`${String(token.start)}-${token.name}`}>
                <Chip
                  label={shown}
                  removeLabel={t('ui.searchQuery.remove', { filter: shown })}
                  {...(issue === undefined ? {} : { invalid: issue })}
                  onRemove={() => {
                    remove(token);
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
