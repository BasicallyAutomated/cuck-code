/**
 * SearchQueryBar — a project search's query as a small search form: the text (Enter submits), Match case and
 * Regular expression (Checkboxes), the files to include (a glob) and Search, in a Form inside a search landmark;
 * nothing is sent while typing.
 */
import { t } from '../../adapters/strings.ts';
import type { SearchQueryBarProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { Form } from '../../Form/Form.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import styles from './SearchQueryBar.module.css';

export function SearchQueryBar({
  label,
  query,
  onQueryChange,
  options,
  onOptionsChange,
  onSearch,
  pending = false,
}: SearchQueryBarProps) {
  const name = label ?? t('ui.codeWorkspace.search.label');
  const submit = (): void => {
    if (query.trim() === '' || pending) return;
    onSearch();
  };
  return (
    <div role="search" aria-label={name} data-ui="search-query-bar">
      <Form onSubmit={submit}>
        <div className={styles['search-query-bar']}>
          <TextField label={name} type="search" value={query} onChange={onQueryChange} autoComplete="off" />
          <div className={styles['options']}>
            <Checkbox
              label={t('ui.codeWorkspace.search.caseSensitive')}
              checked={options.caseSensitive}
              onChange={(caseSensitive) => {
                onOptionsChange({ ...options, caseSensitive });
              }}
            />
            <Checkbox
              label={t('ui.codeWorkspace.search.regex')}
              checked={options.regex}
              onChange={(regex) => {
                onOptionsChange({ ...options, regex });
              }}
            />
          </div>
          <TextField
            label={t('ui.codeWorkspace.search.include')}
            description={t('ui.codeWorkspace.search.includeHint')}
            value={options.include}
            onChange={(include) => {
              onOptionsChange({ ...options, include });
            }}
            autoComplete="off"
          />
          <div className={styles['actions']}>
            <Button type="submit" variant="secondary" icon="search" loading={pending} disabled={query.trim() === ''}>
              {t('ui.codeWorkspace.search.submit')}
            </Button>
          </div>
        </div>
      </Form>
    </div>
  );
}
