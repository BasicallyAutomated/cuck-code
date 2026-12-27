import { lazy, Suspense, useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { ShellPage } from '../../app/shell/index.ts';
import { useUpdateSearchParams } from '../../app/url-search.ts';
import { useCopy } from '../../copy/index.ts';
import { Spinner, Stack, Tabs, Text } from '@cuckcode/ui';
import styles from './databases.module.css';
import {
  DATABASE_PARAM,
  DATABASES_VIEW_IDS,
  DATABASES_VIEW_PARAM,
  isDatabasesViewId,
  type DatabasesViewId,
} from './params.ts';
import { DatabaseList } from './views/DatabaseList.tsx';

const DeploymentList = lazy(() =>
  import('./views/DeploymentList.tsx').then((module) => ({ default: module.DeploymentList })),
);
const DatabaseDetail = lazy(() =>
  import('./views/DatabaseDetail.tsx').then((module) => ({ default: module.DatabaseDetail })),
);

/**
 * /databases: what the organisation's projects run on — its linked databases (SQLite files and PostgreSQL databases)
 * and deployments (the deploy desk's targets), each with notes its linked projects' chats are told, and the projects
 * it is linked to. Managers add, change and link them, browse a database (tables, paged rows, a read-only query) and
 * propose a row change, or ask for a deployment's restart or stop: both are approval cards and nothing happens until
 * a person approves. `?view=` picks Databases or Deployments; `?database=<id>` opens one database's page.
 */
export function DatabasesPage() {
  const t = useCopy();
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  const requested = params.get(DATABASES_VIEW_PARAM);
  const view: DatabasesViewId = isDatabasesViewId(requested) ? requested : 'databases';
  const databaseId = params.get(DATABASE_PARAM);
  const onViewChange = useCallback(
    (next: DatabasesViewId) => {
      setParams(
        (current) => {
          const updated = new URLSearchParams();
          if (next !== DATABASES_VIEW_IDS[0]) updated.set(DATABASES_VIEW_PARAM, next);
          for (const [key, value] of current) if (key === 'settings') updated.set(key, value);
          return updated;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const loading = <Spinner label={t('states.loading')} />;

  return (
    <ShellPage title={t('shell.routes.databases')}>
      <div className={styles['content']}>
        {databaseId === null ? (
          <Stack gap="4">
            <Text tone="muted">{t('databases.intro')}</Text>
            <Tabs<DatabasesViewId>
              label={t('databases.viewsLabel')}
              value={view}
              onChange={onViewChange}
              tabs={[
                {
                  value: 'databases',
                  label: t('databases.views.databases'),
                  icon: 'database',
                  panel: view === 'databases' ? <DatabaseList /> : null,
                },
                {
                  value: 'deployments',
                  label: t('databases.views.deployments'),
                  icon: 'server',
                  panel: view === 'deployments' ? <Suspense fallback={loading}>{<DeploymentList />}</Suspense> : null,
                },
              ]}
            />
          </Stack>
        ) : (
          <Suspense fallback={loading}>
            <DatabaseDetail databaseId={databaseId} />
          </Suspense>
        )}
      </div>
    </ShellPage>
  );
}
