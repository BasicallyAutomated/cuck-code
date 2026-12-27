/**
 * The spend tripwire, beside the limits: whether it is watching, each rule as a usage bar (the billed spend in its
 * window against its amount, the subscriptions' equivalent spend said apart, never counted), the trip when it has
 * tripped with Resume for an admin, and the editor (`?tripwire=edit`, so the supervisor chip can link straight to it).
 * The limits cap a day, a week or a month; the tripwire catches a burst within minutes.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import type { SpendTripwireStatus, UpdateSpendTripwireRequest } from '../../api/contract/index.ts';
import { Badge, Button, Callout, Heading, Inline, Stack, StateView, Text, UsageMeter, useToast } from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import { useMutationErrorToast } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import { asCopy, formatMoney, formatWhen, windowWords } from './labels.ts';
import { SPEND_TRIPWIRE_KEY, spendTripwireQuery } from './queries.ts';
import { TripwireDialog } from './TripwireDialog.tsx';
import type { SpendView } from './use-spend.ts';

const TONE = { armed: 'success', tripped: 'danger', off: 'neutral' } as const;

function Status({ status }: { readonly status: SpendTripwireStatus }) {
  const t = useCopy();
  const trip = status.trip;
  return (
    <Stack gap="4">
      <Inline gap="2" wrap align="center">
        <Badge tone={TONE[status.state]}>{t(`spend.tripwire.state.${status.state}`)}</Badge>
        {status.graceUntil === null ? null : (
          <Text size="sm" tone="muted">
            {t('spend.tripwire.grace', { when: formatWhen(status.graceUntil) })}
          </Text>
        )}
      </Inline>
      {trip?.rule === undefined || trip.rule === null ? null : (
        <Text size="sm">
          {t('spend.tripwire.trippedBody', {
            spent: formatMoney(trip.billedUsd ?? 0),
            window: windowWords(trip.rule.windowMinutes),
            amount: formatMoney(trip.rule.maxUsd),
          })}
        </Text>
      )}
      <Stack as="ul" gap="4" aria-label={t('spend.tripwire.title')}>
        {status.rules.map((rule) => {
          const window = windowWords(rule.windowMinutes);
          const label = t('spend.tripwire.rule', { amount: formatMoney(rule.maxUsd), window });
          const caption = [
            rule.enabled
              ? t('spend.tripwire.figures', { spent: formatMoney(rule.billedUsd), window })
              : t('spend.tripwire.ruleOff'),
            ...(rule.equivalentUsd > 0
              ? [t('spend.tripwire.equivalent', { amount: formatMoney(rule.equivalentUsd) })]
              : []),
          ].join(' · ');
          return (
            <Stack as="li" key={rule.id} gap="1">
              <UsageMeter
                label={label}
                used={rule.billedUsd}
                limit={rule.maxUsd}
                caption={asCopy(caption)}
                showLevel={rule.enabled && status.state !== 'off'}
              />
            </Stack>
          );
        })}
      </Stack>
    </Stack>
  );
}

export function SpendTripwire({ view }: { readonly view: SpendView }) {
  const t = useCopy();
  const toast = useToast();
  const fail = useMutationErrorToast();
  const { api } = useServices();
  const client = useQueryClient();
  const query = useQuery(spendTripwireQuery(api));
  const [params] = useSearchParams();
  const editing = params.get('tripwire') === 'edit';
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const close = () => {
    view.set({ tripwire: null });
  };
  const save = useMutation({
    mutationFn: (body: UpdateSpendTripwireRequest) => api.updateSpendTripwire(body),
    onSuccess: (next) => {
      client.setQueryData(SPEND_TRIPWIRE_KEY, next);
      close();
    },
    onError: fail(t('spend.tripwire.saveFailed')),
  });
  const resume = useMutation({
    mutationFn: () => api.resumeSpendTripwire(),
    onSuccess: (next) => {
      client.setQueryData(SPEND_TRIPWIRE_KEY, next);
      toast.show({ title: t('spend.tripwire.resumed'), tone: 'success' });
    },
    onError: fail(t('spend.tripwire.resumeFailed')),
  });
  const data = query.data;
  return (
    <Stack gap="3" as="section" aria-labelledby="spend-tripwire-title">
      <Inline gap="3" wrap justify="between" align="center">
        <Heading level={3} size="md" id="spend-tripwire-title">
          {t('spend.tripwire.title')}
        </Heading>
        {data?.canManage === true ? (
          <Button
            size="sm"
            variant="secondary"
            icon="edit"
            onClick={() => {
              view.set({ tripwire: 'edit' }, true);
            }}
          >
            {t('spend.tripwire.edit')}
          </Button>
        ) : null}
      </Inline>
      <Text tone="muted">{t('spend.tripwire.intro')}</Text>
      {data?.state === 'tripped' ? (
        <Callout tone="danger" icon="warning" title={t('spend.tripwire.trippedTitle')}>
          {data.canManage ? (
            <Inline>
              <Button
                variant="danger"
                size="sm"
                icon="play"
                loading={resume.isPending}
                onClick={() => {
                  resume.mutate();
                }}
              >
                {t('spend.tripwire.resume')}
              </Button>
            </Inline>
          ) : (
            <Text size="sm">{t('spend.tripwire.askAdmin')}</Text>
          )}
        </Callout>
      ) : null}
      <StateView<SpendTripwireStatus>
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('spend.tripwire.regionLabel')}
        errorTitle={t('spend.tripwire.errorTitle')}
        isEmpty={(status) => status.rules.length === 0}
        empty={{ icon: 'budget', title: t('spend.tripwire.state.off'), description: t('spend.tripwire.intro') }}
      >
        {(status) => <Status status={status} />}
      </StateView>
      {data !== undefined && !data.canManage ? (
        <Text size="sm" tone="muted">
          {t('spend.tripwire.readOnly')}
        </Text>
      ) : null}
      {editing && data?.canManage === true ? (
        <TripwireDialog
          open
          status={data}
          pending={save.isPending}
          onOpenChange={(open) => {
            if (!open) close();
          }}
          onSave={(body) => {
            save.mutate(body);
          }}
        />
      ) : null}
    </Stack>
  );
}
