/**
 * The limits: one usage bar per limit (its scope, its window, the state in words: within, near, reached, resumed
 * or off), what a dollar limit could not count ("+N unpriced calls (X tokens) not counted"), and Edit, Remove and
 * Resume. The editor opens from the URL (`?limit=<id>` or `?limit=new`), so "Raise limit" on a paused session
 * can link straight to it. In the hosted app several servers count at once: a limit can be passed by a little
 * before it stops, and the panel says so.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { Badge, Button, ConfirmDialog, Heading, Inline, Stack, StateView, Text, UsageMeter } from '@cuckcode/ui';
import type { SpendLimitList, SpendLimitScopeKind, SpendLimitWithProgress } from '../../api/contract/index.ts';
import { hubBuild } from '../../../config/hub.ts';
import { useCopy } from '../../copy/index.ts';
import { useServices } from '../services.ts';
import { formatCount, pluralForm, toAsyncState } from '../shell/index.ts';
import { asCopy, formatMoney, formatTokens, formatWhen, scopeLabel } from './labels.ts';
import { LimitDialog, type ScopeOptions, type Unpriced } from './LimitDialog.tsx';
import { NEW_LIMIT } from './params.ts';
import { spendLimitsQuery } from './queries.ts';
import {
  useCreateSpendLimit,
  useDeleteSpendLimit,
  useResumeSpendLimit,
  useUpdateSpendLimit,
  type SpendView,
} from './use-spend.ts';

export interface SpendLimitsProps {
  readonly view: SpendView;
  readonly options: ScopeOptions;
  readonly nameOf: (kind: 'project' | 'model' | 'account', id: string) => string;
  readonly unpricedFor: (kind: SpendLimitScopeKind, id: string | null) => Unpriced;
}

function LimitRow({
  entry,
  nameOf,
  onEdit,
  onRemove,
  onResume,
  resuming,
}: {
  readonly entry: SpendLimitWithProgress;
  readonly nameOf: (kind: 'project' | 'model' | 'account', id: string) => string;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  readonly onResume: () => void;
  readonly resuming: boolean;
}) {
  const t = useCopy();
  const { limit, progress } = entry;
  const usd = limit.amountTokens === null;
  const amount = (usd ? limit.amountUsd : limit.amountTokens) ?? 0;
  const spent = usd ? progress.spentUsd : progress.spentTokens;
  const figures = usd
    ? t(`spend.limits.figures.usd.${limit.window}`, { spent: formatMoney(spent), amount: formatMoney(amount) })
    : t(`spend.limits.figures.tokens.${limit.window}`, { spent: formatTokens(spent), amount: formatTokens(amount) });
  const caption = [
    figures,
    progress.state === 'resumed' && limit.resumeUntil !== null
      ? t('spend.limits.resumedUntil', { when: formatWhen(limit.resumeUntil) })
      : t('spend.limits.resets', { when: formatWhen(progress.resetsAt) }),
    ...(usd && progress.unpricedCalls > 0
      ? [
          t(`spend.limits.unpriced.${pluralForm(progress.unpricedCalls)}`, {
            count: formatCount(progress.unpricedCalls),
            tokens: formatTokens(progress.unpricedTokens),
          }),
        ]
      : []),
  ].join(' · ');
  const name = scopeLabel(limit, nameOf);
  const state = limit.enabled ? progress.state : 'off';
  return (
    <Stack as="li" gap="2" aria-label={asCopy(name)}>
      <Inline gap="2" wrap align="center">
        {/* The bar says "Almost at the limit" and "Limit reached" itself; a resumed or switched-off limit is said here. */}
        {state === 'resumed' || state === 'off' ? (
          <Badge tone={state === 'resumed' ? 'accent' : 'neutral'}>{t(`spend.limits.state.${state}`)}</Badge>
        ) : null}
        <Text size="sm" tone="muted">
          {t('spend.limits.summary', {
            action: t(`spend.limits.action.${limit.action}`),
            source: t(`spend.limits.source.${limit.source}`),
          })}
        </Text>
      </Inline>
      <UsageMeter
        label={asCopy(name)}
        used={spent}
        limit={amount}
        warnAt={limit.warnPct / 100}
        caption={asCopy(caption)}
        showLevel={state !== 'resumed' && state !== 'off'}
      />
      <Inline gap="2" wrap>
        <Button size="sm" variant="secondary" icon="edit" onClick={onEdit}>
          {t('spend.limits.edit', { name })}
        </Button>
        {progress.state === 'reached' && limit.enabled ? (
          <Button size="sm" variant="secondary" icon="play" loading={resuming} onClick={onResume}>
            {t('spend.limits.resume')}
          </Button>
        ) : null}
        {limit.source === 'limit' ? (
          <Button size="sm" variant="ghost" icon="trash" onClick={onRemove}>
            {t('spend.limits.remove', { name })}
          </Button>
        ) : null}
      </Inline>
    </Stack>
  );
}

export function SpendLimits({ view, options, nameOf, unpricedFor }: SpendLimitsProps) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(spendLimitsQuery(api));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const create = useCreateSpendLimit();
  const update = useUpdateSpendLimit();
  const remove = useDeleteSpendLimit();
  const resume = useResumeSpendLimit();
  const [removing, setRemoving] = useState<SpendLimitWithProgress | null>(null);
  const editing = view.limit;
  const editingEntry =
    editing === null || editing === NEW_LIMIT
      ? null
      : (query.data?.limits.find((entry) => entry.limit.id === editing) ?? null);
  const dialogOpen = editing === NEW_LIMIT || editingEntry !== null;
  const close = () => {
    view.set({ limit: null });
  };
  return (
    <Stack gap="3" as="section" aria-labelledby="spend-limits-title">
      <Inline gap="3" wrap justify="between" align="center">
        <Heading level={3} size="md" id="spend-limits-title">
          {t('spend.limits.title')}
        </Heading>
        <Button
          size="sm"
          icon="plus"
          onClick={() => {
            view.set({ limit: NEW_LIMIT }, true);
          }}
        >
          {t('spend.limits.add')}
        </Button>
      </Inline>
      <Text tone="muted">{t('spend.limits.intro')}</Text>
      {hubBuild() ? (
        <Text size="sm" tone="muted">
          {t('spend.limits.overshoot')}
        </Text>
      ) : null}
      <StateView<SpendLimitList>
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('spend.limits.regionLabel')}
        errorTitle={t('spend.limits.errorTitle')}
        isEmpty={(data) => data.limits.length === 0}
        empty={{
          icon: 'budget',
          title: t('spend.limits.empty.title'),
          description: t('spend.limits.empty.description'),
        }}
      >
        {(data) => (
          <Stack as="ul" gap="5" aria-label={t('spend.limits.listLabel')}>
            {data.limits.map((entry) => (
              <LimitRow
                key={entry.limit.id}
                entry={entry}
                nameOf={nameOf}
                resuming={resume.isPending && resume.variables === entry.limit.id}
                onEdit={() => {
                  view.set({ limit: entry.limit.id }, true);
                }}
                onRemove={() => {
                  setRemoving(entry);
                }}
                onResume={() => {
                  resume.mutate(entry.limit.id);
                }}
              />
            ))}
          </Stack>
        )}
      </StateView>
      {dialogOpen ? (
        <LimitDialog
          key={editing ?? ''}
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
          limit={editingEntry?.limit ?? null}
          options={options}
          unpricedFor={unpricedFor}
          pending={create.isPending || update.isPending}
          onCreate={(input) => {
            create.mutate(input, { onSuccess: close });
          }}
          onUpdate={(patch) => {
            if (editingEntry === null) return;
            update.mutate({ id: editingEntry.limit.id, patch }, { onSuccess: close });
          }}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t('spend.limits.removeConfirm.title')}
        description={t('spend.limits.removeConfirm.description')}
        confirmLabel={t('spend.limits.removeConfirm.confirm')}
        tone="danger"
        onConfirm={() => (removing === null ? undefined : remove.mutateAsync(removing.limit.id).then(() => undefined))}
      />
    </Stack>
  );
}
