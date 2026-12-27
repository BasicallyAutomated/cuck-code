/**
 * HelpSearch — the help center's search field and its results (props and when to use it: ../../types.ts). The count
 * line is a polite status that stays mounted (so each new count is announced) and stays quiet while `busy`.
 */
import { t } from '../../adapters/strings.ts';
import type { HelpSearchProps } from '../../types.ts';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { TextField } from '../../TextField/TextField.tsx';
import { HelpArticleList } from '../HelpArticleList/HelpArticleList.tsx';
import styles from './HelpSearch.module.css';

export function HelpSearch({ query, onQueryChange, results, onOpen, label, busy = false, ref }: HelpSearchProps) {
  const trimmed = query.trim();
  const searching = trimmed !== '';
  const status =
    !searching || busy
      ? ''
      : results.length === 0
        ? t('ui.help.search.none', { query: trimmed })
        : t(`ui.help.search.results.${pluralForm(results.length)}`, { count: formatCount(results.length) });
  return (
    <div className={styles['help-search']} data-ui="help-search" role="search">
      <TextField
        type="search"
        label={label ?? t('ui.help.search.label')}
        placeholder={t('ui.help.search.placeholder')}
        autoComplete="off"
        value={query}
        onChange={onQueryChange}
        {...(ref === undefined ? {} : { ref })}
      />
      <p className={styles['status']} role="status">
        {status}
      </p>
      {searching && !busy ? (
        <HelpArticleList
          label={t('ui.help.search.resultsLabel', { query: trimmed })}
          articles={results}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  );
}
