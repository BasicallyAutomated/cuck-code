/**
 * One database's page (`/databases?database=<id>`): where it is, how it connects (a credential by name), its notes and
 * linked projects, then — for the organisation's managers — its tables with a paged rows grid and a read-only query
 * box. Everything that would write is a proposal (ProposeChangeDialog) that waits for a person's approval.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { Id, LinkedDatabase, LinkedDatabaseList } from '../../../api/contract/index.ts';
import { paths } from '../../../app/route-paths.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Badge,
  Breadcrumbs,
  Button,
  Callout,
  Card,
  DescriptionList,
  EmptyState,
  Heading,
  Inline,
  MetaLine,
  Stack,
  StateView,
  Tabs,
  Text,
} from '@cuckcode/ui';
import { databasesQuery } from '../queries.ts';
import { useDatabaseFacts } from './database-facts.ts';
import { useProjectNames } from './project-names.ts';
import { ProjectChips } from './projects.tsx';
import { QueryBox } from './QueryBox.tsx';
import { TablesBrowser } from './TablesBrowser.tsx';

const DatabaseDialog = lazy(() =>
  import('./DatabaseDialog.tsx').then((module) => ({ default: module.DatabaseDialog })),
);

type BrowseView = 'tables' | 'query';

export function DatabaseDetail({ databaseId }: { readonly databaseId: Id }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(databasesQuery(api));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('databases.detail.facts')}
      errorTitle={t('databases.errorTitle')}
    >
      {(data: LinkedDatabaseList) => {
        const database = data.databases.find((each) => each.id === databaseId);
        return database === undefined ? (
          <Stack gap="4">
            <Trail name={null} />
            <EmptyState
              icon="database"
              title={t('databases.detail.missing.title')}
              description={t('databases.detail.missing.description')}
            />
          </Stack>
        ) : (
          <Database database={database} />
        );
      }}
    </StateView>
  );
}

function Trail({ name }: { readonly name: string | null }) {
  const t = useCopy();
  return (
    <Breadcrumbs
      label={t('databases.detail.trail')}
      items={[
        { id: 'all', label: t('databases.detail.back'), to: paths.route('databases') },
        ...(name === null ? [] : [{ id: 'this', label: name }]),
      ]}
    />
  );
}

function Database({ database }: { readonly database: LinkedDatabase }) {
  const t = useCopy();
  const names = useProjectNames();
  const facts = useDatabaseFacts(database.engine === 'postgres' && database.canManage);
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<BrowseView>('tables');
  const location = facts(database);
  return (
    <Stack gap="6">
      <Trail name={database.name} />
      <Stack gap="3">
        <Inline gap="3" justify="between" align="center" wrap>
          <Inline gap="2" align="center" wrap>
            <Heading level={2} size="lg">
              {database.name}
            </Heading>
            <Badge tone="accent">{t(`databases.engine.${database.engine}`)}</Badge>
            {database.canManage ? null : <Badge>{t('databases.viewOnly')}</Badge>}
          </Inline>
          {database.canManage ? (
            <Button
              icon="edit"
              onClick={() => {
                setEditing(true);
              }}
            >
              {t('databases.edit')}
            </Button>
          ) : null}
        </Inline>
        {location.length === 0 ? null : (
          <MetaLine items={location} separator="none" size="sm" label={t('databases.detail.location')} />
        )}
      </Stack>
      <Card variant="outline">
        <DescriptionList
          label={t('databases.detail.facts')}
          layout="properties"
          items={[
            {
              id: 'notes',
              term: t('databases.detail.notes'),
              details:
                database.notes === '' ? (
                  <Text size="sm" tone="subtle">
                    {t('databases.noNotes')}
                  </Text>
                ) : (
                  <Text size="sm" preserveLines>
                    {database.notes}
                  </Text>
                ),
            },
            {
              id: 'projects',
              term: t('databases.detail.projects'),
              details: <ProjectChips projectIds={database.projectIds} names={names} />,
            },
          ]}
        />
      </Card>
      {database.canManage ? (
        <Stack gap="3">
          <Heading level={2} size="md">
            {t('databases.detail.browse')}
          </Heading>
          <Tabs<BrowseView>
            label={t('databases.detail.browse')}
            value={view}
            onChange={setView}
            tabs={[
              {
                value: 'tables',
                label: t('databases.detail.tables'),
                icon: 'table',
                panel: view === 'tables' ? <TablesBrowser database={database} /> : null,
              },
              {
                value: 'query',
                label: t('databases.detail.query'),
                icon: 'search',
                panel: view === 'query' ? <QueryBox database={database} /> : null,
              },
            ]}
          />
        </Stack>
      ) : (
        <Callout tone="neutral" icon="info">
          {t('databases.detail.viewOnly')}
        </Callout>
      )}
      {editing ? (
        <Suspense fallback={null}>
          <DatabaseDialog
            database={database}
            onClose={() => {
              setEditing(false);
            }}
          />
        </Suspense>
      ) : null}
    </Stack>
  );
}
