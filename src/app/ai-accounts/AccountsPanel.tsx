/**
 * The accounts list with its pool, used by Admin › AI accounts (the organisation's) and Settings › My AI accounts
 * (the person's). One component, one prop: `scope`. Accounts of the other scope are not shown here.
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { AiAccount, AiAccountScope, AiAccountStatus } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Button, Inline, ListRow, RowList, Stack, StateView, Text, useConfirm, type MetaItem } from '@cuckcode/ui';
import { BilledTo } from './BilledTo.tsx';
import { PoolEditor } from './PoolEditor.tsx';
import { claudeAccountQuery, claudeProjectsQuery } from './claude/queries.ts';
import { aiAccountsQuery } from './queries.ts';
import { UsageLine } from './UsageLine.tsx';

/** The add / replace dialog loads the first time it opens (its form kit is not in the panel's chunk). */
const AccountDialog = lazy(() => import('./AccountDialog.tsx').then((module) => ({ default: module.AccountDialog })));
const ServesDialog = lazy(() => import('./ServesDialog.tsx').then((module) => ({ default: module.ServesDialog })));
/** Accounts of a server of one's own: they say which models (chat, embedding, rerank) the server answers. */
const OWN_SERVER: ReadonlySet<AiAccount['vendor']> = new Set(['openai-compatible', 'local', 'ollama']);
import { useCheckAccountKey, useDeleteAccount, useUpdateAccount } from './use-accounts.ts';

const time = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};

export function AccountsPanel({ scope }: { readonly scope: AiAccountScope }) {
  const t = useCopy();
  const { api } = useServices();
  const confirm = useConfirm();
  const query = useQuery(aiAccountsQuery(api));
  const update = useUpdateAccount();
  const remove = useDeleteAccount();
  const checkKey = useCheckAccountKey();
  const [adding, setAdding] = useState(false);
  const [replacing, setReplacing] = useState<AiAccount | null>(null);
  const [serving, setServing] = useState<AiAccount | null>(null);
  const [openUsage, setOpenUsage] = useState<string | null>(null);
  // Which projects run on each Claude subscription is asked per project (one request each), so only when there is a
  // subscription to say it about (each answer is kept for a minute); a list endpoint for all of them is the next step.
  const hasSubscription = (query.data?.accounts ?? []).some(
    (account) => account.scope === scope && account.kind === 'claude-subscription',
  );
  const projects = useQuery({ ...claudeProjectsQuery(api), enabled: hasSubscription });
  const assignments = useQueries({
    queries: hasSubscription ? (projects.data?.data ?? []).map((project) => claudeAccountQuery(api, project.id)) : [],
  });
  /** Project names per subscription account id, from each project's own assignment. */
  const assignedTo = (accountId: string): string[] =>
    assignments.flatMap((assignment, index) =>
      assignment.data?.account?.id === accountId ? [projects.data?.data[index]?.name ?? ''] : [],
    );
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const statusLabel = (status: AiAccountStatus): string => {
    switch (status.kind) {
      case 'active':
        return t('aiAccounts.accounts.status.active');
      case 'limited':
        if (status.reason === 'key-rejected') {
          return status.since === undefined || status.recheckMinutes === undefined
            ? t('aiAccounts.accounts.status.keyRejected')
            : t('aiAccounts.accounts.status.keyRejectedHeld', {
                since: time(status.since),
                minutes: String(status.recheckMinutes),
              });
        }
        return status.since === undefined
          ? t('aiAccounts.accounts.status.limited', { time: time(status.until) })
          : t('aiAccounts.accounts.status.limitedSince', {
              reason: t(`aiAccounts.accounts.reason.${status.reason}`),
              since: time(status.since),
              time: time(status.until),
            });
      case 'over-budget':
        return status.until === null
          ? t('aiAccounts.accounts.status.overBudget')
          : t('aiAccounts.accounts.status.overBudgetUntil', { time: time(status.until) });
      case 'revoked':
        return t('aiAccounts.accounts.status.revoked');
    }
  };
  const metaOf = (account: AiAccount): MetaItem[] => [
    { id: 'vendor', label: t(`aiAccounts.accounts.vendors.${account.vendor}`) },
    ...(account.kind === 'claude-subscription'
      ? [
          { id: 'kind', label: t('aiAccounts.accounts.subscription.kind') },
          {
            id: 'projects',
            label:
              assignedTo(account.id).length === 0
                ? t('aiAccounts.accounts.subscription.noProjects')
                : t('aiAccounts.accounts.subscription.projects', { projects: assignedTo(account.id).join(', ') }),
          },
        ]
      : [
          {
            id: 'hint',
            label:
              account.secretHint === ''
                ? t('aiAccounts.accounts.noHint')
                : t('aiAccounts.accounts.keyHint', { hint: account.secretHint }),
            mono: true,
          },
        ]),
    { id: 'status', label: statusLabel(account.status) },
    ...(account.budget === null
      ? []
      : [
          {
            id: 'budget',
            label: t(
              account.budget.window === 'day'
                ? 'aiAccounts.accounts.budget.perDay'
                : account.budget.window === 'week'
                  ? 'aiAccounts.accounts.budget.perWeek'
                  : 'aiAccounts.accounts.budget.perMonth',
              { limit: String(account.budget.limit) },
            ),
          },
        ]),
  ];

  return (
    <Stack gap="6">
      <Text size="sm" tone="muted">
        {t('aiAccounts.secretsNote')}
      </Text>
      <BilledTo />
      <Inline justify="end">
        <Button
          icon="plus"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('aiAccounts.accounts.add')}
        </Button>
      </Inline>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('aiAccounts.accounts.regionLabel')}
        isEmpty={(data) => data.accounts.filter((account) => account.scope === scope).length === 0}
        empty={{
          icon: 'apiKey',
          title: t('aiAccounts.accounts.empty.title'),
          description: t('aiAccounts.accounts.empty.description'),
        }}
        errorTitle={t('aiAccounts.accounts.errorTitle')}
      >
        {(data) => (
          <Stack gap="4">
            <RowList label={t('aiAccounts.accounts.listLabel')}>
              {data.accounts
                .filter((account) => account.scope === scope)
                .map((account) => (
                  <ListRow
                    key={account.id}
                    title={account.label}
                    meta={metaOf(account)}
                    trailing={
                      <Inline gap="2" wrap>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setOpenUsage(openUsage === account.id ? null : account.id);
                          }}
                        >
                          {t('aiAccounts.usage.title')}
                        </Button>
                        {account.status.kind === 'limited' && account.kind === 'api-key' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={checkKey.isPending && checkKey.variables === account.id}
                            onClick={() => {
                              checkKey.mutate(account.id);
                            }}
                          >
                            {t('aiAccounts.accounts.checkNow')}
                          </Button>
                        ) : null}
                        {account.status.kind === 'revoked' || account.kind !== 'api-key' ? null : (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setReplacing(account);
                            }}
                          >
                            {t('aiAccounts.accounts.replaceKey')}
                          </Button>
                        )}
                        {account.status.kind === 'revoked' ||
                        account.kind !== 'api-key' ||
                        !OWN_SERVER.has(account.vendor) ? null : (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setServing(account);
                            }}
                          >
                            {t('aiAccounts.accounts.serves.action')}
                          </Button>
                        )}
                        {account.status.kind === 'revoked' ? null : (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={update.isPending && update.variables.id === account.id}
                            onClick={() => {
                              void confirm({
                                title: t('aiAccounts.accounts.revokeConfirm.title', { label: account.label }),
                                description: t('aiAccounts.accounts.revokeConfirm.description'),
                                confirmLabel: t('aiAccounts.accounts.revokeConfirm.confirm'),
                                tone: 'danger',
                              }).then((yes) => {
                                if (yes) update.mutate({ id: account.id, patch: { revoked: true } });
                              });
                            }}
                          >
                            {t('aiAccounts.accounts.revoke')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          icon="trash"
                          loading={remove.isPending && remove.variables === account.id}
                          onClick={() => {
                            void confirm({
                              title: t('aiAccounts.accounts.deleteConfirm.title', { label: account.label }),
                              description: t('aiAccounts.accounts.deleteConfirm.description'),
                              confirmLabel: t('aiAccounts.accounts.deleteConfirm.confirm'),
                              tone: 'danger',
                            }).then((yes) => {
                              if (yes) remove.mutate(account.id);
                            });
                          }}
                        >
                          {t('aiAccounts.accounts.delete')}
                        </Button>
                      </Inline>
                    }
                  />
                ))}
            </RowList>
            {openUsage === null ? null : <UsageLine accountId={openUsage} />}
            <PoolEditor scope={scope} accounts={data.accounts} />
          </Stack>
        )}
      </StateView>
      <Suspense fallback={null}>
        {adding ? (
          <AccountDialog
            scope={scope}
            onClose={() => {
              setAdding(false);
            }}
          />
        ) : null}
        {serving === null ? null : (
          <ServesDialog
            account={serving}
            onClose={() => {
              setServing(null);
            }}
          />
        )}
        {replacing === null ? null : (
          <AccountDialog
            scope={scope}
            replacing={replacing}
            onClose={() => {
              setReplacing(null);
            }}
          />
        )}
      </Suspense>
    </Stack>
  );
}
