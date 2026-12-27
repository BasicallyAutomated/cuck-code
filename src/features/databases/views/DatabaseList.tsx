/**
 * The organisation's databases: a count and Add database (managers), then a grid of cards — engine, where it lives,
 * the credential it connects with (by name), its notes and its linked projects. A card opens the database's page
 * (`?database=`); a manager edits or removes it from the card.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { LinkedDatabase, LinkedDatabaseList } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { formatCount, pluralForm, toAsyncState } from '../../../app/shell/index.ts';
import { useUrlOverlay } from '../../../app/url-overlay.ts';
import { useCopy } from '../../../copy/index.ts';
import { Badge, Button, Grid, ItemCard, Stack, StateView, Text, useAnnounce, useConfirm } from '@cuckcode/ui';
import styles from '../databases.module.css';
import { canAddTo } from '../logic.ts';
import { DATABASE_PARAM } from '../params.ts';
import { databasesQuery } from '../queries.ts';
import { dropDatabase, useDatabasesMutation } from '../use-databases.ts';
import { useDatabaseFacts } from './database-facts.ts';
import { useProjectNames } from './project-names.ts';
import { ProjectChips } from './projects.tsx';

const DatabaseDialog = lazy(() =>
  import('./DatabaseDialog.tsx').then((module) => ({ default: module.DatabaseDialog })),
);

export function DatabaseList() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(databasesQuery(api));
  const names = useProjectNames();
  const facts = useDatabaseFacts(
    query.data?.databases.some((each) => each.engine === 'postgres' && each.canManage) ?? false,
  );
  const page = useUrlOverlay(DATABASE_PARAM);
  const confirm = useConfirm();
  const announce = useAnnounce();
  const [editing, setEditing] = useState<LinkedDatabase | 'new' | null>(null);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const remove = useDatabasesMutation({
    run: (client, database: LinkedDatabase) => client.deleteLinkedDatabase(database.id),
    onSuccess: (_result, database, cache) => {
      dropDatabase(cache, database.id);
      announce(t('databases.removeDialog.removed', { name: database.name }));
    },
    failureTitle: 'databases.removeDialog.failed',
  });
  const onRemove = async (database: LinkedDatabase) => {
    const yes = await confirm({
      title: t('databases.removeDialog.title', { name: database.name }),
      description: t('databases.removeDialog.database'),
      confirmLabel: t('databases.removeDialog.confirm'),
      tone: 'danger',
    });
    if (yes) remove.mutate(database);
  };
  const list = query.data?.databases;
  const count = list?.length;

  return (
    <Stack gap="4">
      <div className={styles['toolbar']}>
        <Text size="sm" tone="muted">
          {count === undefined
            ? ''
            : t(`databases.count.${pluralForm(count) === 'one' ? 'one' : 'other'}`, { count: formatCount(count) })}
        </Text>
        {list !== undefined && canAddTo(list) ? (
          <Button
            variant="primary"
            icon="plus"
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('databases.add')}
          </Button>
        ) : null}
      </div>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('databases.regionLabel')}
        isEmpty={(data: LinkedDatabaseList) => data.databases.length === 0}
        empty={{
          icon: 'database',
          title: t('databases.empty.title'),
          description: t('databases.empty.description'),
        }}
        errorTitle={t('databases.errorTitle')}
      >
        {(data) => (
          <Grid as="ul" minColumn="md" gap="4" aria-label={t('databases.views.databases')}>
            {data.databases.map((database) => (
              <ItemCard
                key={database.id}
                as="li"
                icon="database"
                title={database.name}
                badges={
                  <>
                    <Badge tone="accent">{t(`databases.engine.${database.engine}`)}</Badge>
                    {database.canManage ? null : <Badge>{t('databases.viewOnly')}</Badge>}
                  </>
                }
                meta={facts(database)}
                metaSeparator="none"
                description={
                  database.notes === '' ? (
                    <Text size="sm" tone="subtle">
                      {t('databases.noNotes')}
                    </Text>
                  ) : (
                    database.notes
                  )
                }
                onOpen={() => {
                  page.open(database.id);
                }}
                openLabel={t('databases.open')}
                {...(database.canManage
                  ? {
                      actions: [
                        {
                          id: 'edit',
                          label: t('databases.edit'),
                          icon: 'edit',
                          onSelect: () => {
                            setEditing(database);
                          },
                        },
                      ],
                      actionsLabel: t('databases.actions', { name: database.name }),
                      overflow: [
                        {
                          id: 'remove',
                          label: t('databases.remove'),
                          icon: 'trash',
                          danger: true,
                          onSelect: () => {
                            void onRemove(database);
                          },
                        },
                      ],
                      overflowLabel: t('databases.more', { name: database.name }),
                    }
                  : {})}
              >
                <ProjectChips projectIds={database.projectIds} names={names} />
              </ItemCard>
            ))}
          </Grid>
        )}
      </StateView>
      {editing === null ? null : (
        <Suspense fallback={null}>
          <DatabaseDialog
            database={editing === 'new' ? null : editing}
            onClose={() => {
              setEditing(null);
            }}
          />
        </Suspense>
      )}
    </Stack>
  );
}
