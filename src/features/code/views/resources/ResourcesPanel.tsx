/**
 * The Code tab's Resources panel: the project's linked databases and deployments (`listProjectResources`), each with
 * its notes — what the project's chats are told before they act on it — and a link to the Databases tab, where they
 * are added, linked and browsed. Read-only here: the Databases tab owns every change.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { FEATURES } from '../../../../../config/features.ts';
import type { Id, ProjectResources } from '../../../../api/contract/index.ts';
import { paths, type PageRouteId } from '../../../../app/route-paths.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Heading, IconTile, Link, ListRow, RowList, ScrollArea, Stack, StateView, Text } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';

/** The Databases tab, when the build ships it (a link to it otherwise has nowhere to go). */
const DATABASES_TAB: PageRouteId | undefined = FEATURES.find((id) => id === 'databases');

const projectResourcesKey = (projectId: Id) => ['code', 'resources', projectId] as const;

export function ResourcesPanel() {
  const { project } = useWorkspace();
  return <ProjectResourcesList projectId={project.id} />;
}

/** The panel's body for one project (what its tests render without a workspace). */
export function ProjectResourcesList({ projectId }: { readonly projectId: Id }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery({
    queryKey: projectResourcesKey(projectId),
    queryFn: ({ signal }) => api.listProjectResources(projectId, { signal }),
  });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <ScrollArea label={t('projectResources.regionLabel')} focusable>
      <Stack gap="4" padding="3">
        <Text size="sm" tone="muted">
          {t('projectResources.intro')}
        </Text>
        <StateView
          state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
          label={t('projectResources.listLabel')}
          isEmpty={(data: ProjectResources) => data.databases.length === 0 && data.deployments.length === 0}
          empty={{
            icon: 'database',
            title: t('projectResources.empty.title'),
            description: t('projectResources.empty.description'),
          }}
          errorTitle={t('projectResources.errorTitle')}
        >
          {(data) => (
            <Stack gap="4">
              {data.databases.length === 0 ? null : (
                <Stack gap="2">
                  <Heading level={3} size="xs">
                    {t('projectResources.databases')}
                  </Heading>
                  <RowList label={t('projectResources.databases')}>
                    {data.databases.map((database) => (
                      <ListRow
                        key={database.id}
                        leading={<IconTile icon="database" size="sm" />}
                        title={database.name}
                        description={database.notes}
                        badges={<Badge tone="accent">{t(`projectResources.engine.${database.engine}`)}</Badge>}
                      />
                    ))}
                  </RowList>
                </Stack>
              )}
              {data.deployments.length === 0 ? null : (
                <Stack gap="2">
                  <Heading level={3} size="xs">
                    {t('projectResources.deployments')}
                  </Heading>
                  <RowList label={t('projectResources.deployments')}>
                    {data.deployments.map((deployment) => (
                      <ListRow
                        key={deployment.id}
                        leading={<IconTile icon="server" size="sm" />}
                        title={deployment.name}
                        description={deployment.notes}
                        {...(deployment.url === null
                          ? {}
                          : { meta: [{ id: 'url', label: deployment.url, icon: 'link' as const, mono: true }] })}
                      />
                    ))}
                  </RowList>
                </Stack>
              )}
            </Stack>
          )}
        </StateView>
        {DATABASES_TAB === undefined ? null : (
          <Link to={paths.route(DATABASES_TAB)}>{t('projectResources.manage')}</Link>
        )}
      </Stack>
    </ScrollArea>
  );
}
