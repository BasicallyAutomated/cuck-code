/**
 * The organisation's deployments (the deploy desk's targets it linked): a count and Add deployment (managers), then a
 * card each — its address, whether the desk still lists it, its notes and linked projects — with Restart and Stop.
 * Neither acts: each files an approval card and the person is told it waits for approval.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type {
  DeploymentAction,
  DeploymentControlProposal,
  LinkedDeployment,
  LinkedDeploymentList,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { useLocalPerson } from '../../../app/shell/account/local-person.ts';
import { formatCount, pluralForm, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  Grid,
  ItemCard,
  Link,
  Stack,
  StateView,
  Text,
  useAnnounce,
  useConfirm,
  useToast,
  type ActionSpec,
} from '@cuckcode/ui';
import styles from '../databases.module.css';
import { canAddTo } from '../logic.ts';
import { deploymentsQuery } from '../queries.ts';
import { dropDeployment, useDatabasesMutation } from '../use-databases.ts';
import { useProjectNames } from './project-names.ts';
import { ProjectChips } from './projects.tsx';

const DeploymentDialog = lazy(() =>
  import('./DeploymentDialog.tsx').then((module) => ({ default: module.DeploymentDialog })),
);

interface ControlAsk {
  readonly deployment: LinkedDeployment;
  readonly action: DeploymentAction;
}

export function DeploymentList() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(deploymentsQuery(api));
  const names = useProjectNames();
  // Stopping or restarting a desk target is the app admins' call (as on the deploy desk); the server refuses others.
  const isAdmin = useLocalPerson().data?.admin === true;
  const canControl = (deployment: LinkedDeployment) => deployment.canManage && deployment.onDesk && isAdmin;
  const confirm = useConfirm();
  const announce = useAnnounce();
  const toast = useToast();
  const [editing, setEditing] = useState<LinkedDeployment | 'new' | null>(null);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const control = useDatabasesMutation({
    run: (client, ask: ControlAsk): Promise<DeploymentControlProposal> =>
      client.controlDeployment(ask.deployment.id, { action: ask.action }),
    onSuccess: (_proposal, ask) => {
      toast.show({
        title: t(`databases.deployments.filed.${ask.action}`, { name: ask.deployment.name }),
        description: t('databases.deployments.filed.description'),
        tone: 'accent',
      });
    },
    failureTitle: 'databases.deployments.controlFailed',
  });
  const onControl = async (deployment: LinkedDeployment, action: DeploymentAction) => {
    const yes = await confirm({
      title: t(`databases.deployments.confirm.${action}Title`, { name: deployment.name }),
      description: t('databases.deployments.confirm.description'),
      confirmLabel: t(`databases.deployments.confirm.${action}`),
      tone: action === 'stop' ? 'danger' : 'default',
    });
    if (yes) control.mutate({ deployment, action });
  };

  const remove = useDatabasesMutation({
    run: (client, deployment: LinkedDeployment) => client.deleteLinkedDeployment(deployment.id),
    onSuccess: (_result, deployment, cache) => {
      dropDeployment(cache, deployment);
      announce(t('databases.removeDialog.removed', { name: deployment.name }));
    },
    failureTitle: 'databases.removeDialog.failed',
  });
  const onRemove = async (deployment: LinkedDeployment) => {
    const yes = await confirm({
      title: t('databases.removeDialog.title', { name: deployment.name }),
      description: t('databases.removeDialog.deployment'),
      confirmLabel: t('databases.removeDialog.confirm'),
      tone: 'danger',
    });
    if (yes) remove.mutate(deployment);
  };

  const actionsOf = (deployment: LinkedDeployment): ActionSpec[] => {
    if (!deployment.canManage) return [];
    const busy = (action: DeploymentAction) =>
      control.isPending && control.variables.deployment.id === deployment.id && control.variables.action === action;
    return [
      ...(canControl(deployment)
        ? ([
            {
              id: 'restart',
              label: t('databases.deployments.restart'),
              icon: 'regenerate',
              loading: busy('restart'),
              onSelect: () => {
                void onControl(deployment, 'restart');
              },
            },
            {
              id: 'stop',
              label: t('databases.deployments.stop'),
              icon: 'stop',
              variant: 'danger',
              loading: busy('stop'),
              onSelect: () => {
                void onControl(deployment, 'stop');
              },
            },
          ] satisfies ActionSpec[])
        : []),
      {
        id: 'edit',
        label: t('databases.edit'),
        icon: 'edit',
        onSelect: () => {
          setEditing(deployment);
        },
      },
    ];
  };

  const list = query.data;
  const count = list?.deployments.length;

  return (
    <Stack gap="4">
      <div className={styles['toolbar']}>
        <Text size="sm" tone="muted">
          {count === undefined
            ? ''
            : t(`databases.deployments.count.${pluralForm(count) === 'one' ? 'one' : 'other'}`, {
                count: formatCount(count),
              })}
        </Text>
        {list !== undefined && canAddTo(list.deployments) ? (
          <Button
            variant="primary"
            icon="plus"
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('databases.deployments.add')}
          </Button>
        ) : null}
      </div>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('databases.deployments.regionLabel')}
        isEmpty={(data: LinkedDeploymentList) => data.deployments.length === 0}
        empty={{
          icon: 'server',
          title: t('databases.deployments.empty.title'),
          description: t('databases.deployments.empty.description'),
        }}
        errorTitle={t('databases.deployments.errorTitle')}
      >
        {(data) => (
          <Stack gap="4">
            {data.deployments.some(canControl) ? (
              <Callout tone="neutral" icon="routeApprovals">
                {t('databases.deployments.waits')}
              </Callout>
            ) : null}
            <Grid as="ul" minColumn="md" gap="4" aria-label={t('databases.views.deployments')}>
              {data.deployments.map((deployment) => {
                const actions = actionsOf(deployment);
                return (
                  <ItemCard
                    key={deployment.id}
                    as="li"
                    icon="server"
                    title={deployment.name}
                    status={
                      deployment.onDesk
                        ? { tone: 'success', label: t('databases.deployments.onDesk') }
                        : { tone: 'warning', label: t('databases.deployments.notOnDesk') }
                    }
                    {...(deployment.canManage ? {} : { badges: <Badge>{t('databases.viewOnly')}</Badge> })}
                    {...(deployment.url === null
                      ? {}
                      : {
                          subtitle: (
                            <Link to={deployment.url} external>
                              {deployment.url}
                            </Link>
                          ),
                        })}
                    meta={[
                      {
                        id: 'target',
                        label: t('databases.deployments.target', { id: deployment.targetId }),
                        icon: 'branch',
                        mono: true,
                      },
                    ]}
                    metaSeparator="none"
                    description={
                      deployment.notes === '' ? (
                        <Text size="sm" tone="subtle">
                          {t('databases.noNotes')}
                        </Text>
                      ) : (
                        deployment.notes
                      )
                    }
                    {...(actions.length === 0
                      ? {}
                      : { actions, actionsLabel: t('databases.actions', { name: deployment.name }) })}
                    {...(deployment.canManage
                      ? {
                          overflow: [
                            {
                              id: 'remove',
                              label: t('databases.remove'),
                              icon: 'trash',
                              danger: true,
                              onSelect: () => {
                                void onRemove(deployment);
                              },
                            },
                          ],
                          overflowLabel: t('databases.more', { name: deployment.name }),
                        }
                      : {})}
                  >
                    <Stack gap="2">
                      {deployment.onDesk ? null : (
                        <Text size="sm" tone="warning">
                          {t('databases.deployments.notOnDeskHint')}
                        </Text>
                      )}
                      {deployment.canManage && deployment.onDesk && !isAdmin ? (
                        <Text size="sm" tone="muted">
                          {t('databases.deployments.adminsOnly')}
                        </Text>
                      ) : null}
                      <ProjectChips projectIds={deployment.projectIds} names={names} />
                    </Stack>
                  </ItemCard>
                );
              })}
            </Grid>
          </Stack>
        )}
      </StateView>
      {editing === null ? null : (
        <Suspense fallback={null}>
          <DeploymentDialog
            deployment={editing === 'new' ? null : editing}
            targets={list?.targets ?? []}
            onClose={() => {
              setEditing(null);
            }}
          />
        </Suspense>
      )}
    </Stack>
  );
}
