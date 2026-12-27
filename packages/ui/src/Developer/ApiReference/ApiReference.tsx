/**
 * ApiReference — an API browser (the props' JSDoc in ../../types.ts says when to use it): the index (a FilterBar, the
 * caller's toolbar, the EndpointList) beside the detail slot on wide layouts, above it on compact ones; the index
 * scrolls on its own beside a long detail.
 */
import { t } from '../../adapters/strings.ts';
import type { ApiReferenceProps } from '../../types.ts';
import { pluralForm } from '../../lib/count.ts';
import { FilterBar } from '../../Work/FilterBar/FilterBar.tsx';
import { EndpointList } from '../EndpointList/EndpointList.tsx';
import styles from './ApiReference.module.css';

export function ApiReference({
  label,
  groups,
  selectedId,
  onSelect,
  query,
  onQueryChange,
  detail,
  toolbar,
}: ApiReferenceProps) {
  const count = groups.reduce((total, group) => total + group.endpoints.length, 0);
  return (
    <section className={styles['api-reference']} data-ui="api-reference" aria-label={label}>
      <div className={styles['index']}>
        <FilterBar
          label={t('ui.apiReference.filters')}
          filters={[
            {
              kind: 'search',
              id: 'q',
              label: t('ui.apiReference.search'),
              placeholder: t('ui.apiReference.searchPlaceholder'),
              value: query,
              onChange: onQueryChange,
            },
          ]}
          summary={
            pluralForm(count) === 'one' ? t('ui.apiReference.count.one') : t('ui.apiReference.count.other', { count })
          }
        />
        {toolbar}
        <EndpointList
          label={t('ui.apiReference.endpoints')}
          groups={groups}
          selectedId={selectedId}
          onSelect={onSelect}
          empty={t('ui.apiReference.noMatch')}
        />
      </div>
      <div className={styles['detail']}>{detail}</div>
    </section>
  );
}
