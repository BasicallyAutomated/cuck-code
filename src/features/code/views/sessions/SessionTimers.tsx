/**
 * A chat's timers, in its settings (2026-12-11: timers its agent sets; server/features/schedules/timers.ts): each running one with what it does, how often and when it
 * goes off next, and Cancel; the latest ended ones under them. The agent keeps track through list_timers; the person
 * here.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeSessionTimer } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, formatDateTime, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Inline, Stack, Text, useToast } from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';

const timersKey = (sessionId: string) => [...CODE_QUERY_KEY, 'timers', sessionId] as const;

export function SessionTimers({ sessionId }: { readonly sessionId: string }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState<string | null>(null);
  const timers = useQuery({
    queryKey: timersKey(sessionId),
    queryFn: ({ signal }) => api.listCodeSessionTimers(sessionId, { signal }),
  });
  const list = timers.data?.timers ?? [];
  const running = list.filter((timer) => timer.state === 'running');
  const ended = list.filter((timer) => timer.state !== 'running').slice(0, 3);

  const how = (timer: CodeSessionTimer) => {
    const repeat =
      timer.everyMinutes === null
        ? t('code.agent.limits.timers.once')
        : timer.times === null
          ? t('code.agent.limits.timers.every', { minutes: formatCount(timer.everyMinutes) })
          : t('code.agent.limits.timers.everyTimes', {
              minutes: formatCount(timer.everyMinutes),
              fired: formatCount(timer.fired),
              times: formatCount(timer.times),
            });
    return timer.nextAt === null
      ? repeat
      : t('code.agent.limits.timers.next', { repeat, when: formatDateTime(timer.nextAt) });
  };

  return (
    <Stack gap="2">
      <Stack gap="1">
        <Text weight="semibold">{t('code.agent.limits.timers.title')}</Text>
        <Text size="sm" tone="muted">
          {t('code.agent.limits.timers.description')}
        </Text>
      </Stack>
      {timers.isError ? (
        <Text size="sm" tone="muted">
          {t('code.agent.limits.timers.loadFailed')}
        </Text>
      ) : running.length === 0 ? (
        <Text size="sm" tone="muted">
          {timers.isPending ? t('code.agent.limits.timers.loading') : t('code.agent.limits.timers.none')}
        </Text>
      ) : (
        running.map((timer) => (
          <Inline key={timer.id} gap="3" align="center" justify="between" wrap>
            <Stack gap="0">
              <Text size="sm" weight="semibold">
                {t('code.agent.limits.timers.label', { label: timer.label })}
              </Text>
              <Text size="sm" tone="muted">
                {how(timer)}
              </Text>
            </Stack>
            <Button
              variant="secondary"
              size="sm"
              disabled={cancelling !== null}
              onClick={() => {
                setCancelling(timer.id);
                api
                  .cancelCodeSessionTimer(sessionId, timer.id)
                  .then((next) => {
                    queryClient.setQueryData(timersKey(sessionId), next);
                  })
                  .catch((error: unknown) => {
                    toast.show({
                      title: t('code.agent.limits.timers.cancelFailed'),
                      description: t(`errors.code.${toApiErrorBody(error).code}`),
                      tone: 'danger',
                    });
                  })
                  .finally(() => {
                    setCancelling(null);
                  });
              }}
            >
              {t('code.agent.limits.timers.cancel')}
            </Button>
          </Inline>
        ))
      )}
      {ended.map((timer) => (
        <Text key={timer.id} size="sm" tone="muted">
          {t(timer.state === 'cancelled' ? 'code.agent.limits.timers.cancelled' : 'code.agent.limits.timers.ended', {
            label: timer.label,
          })}
        </Text>
      ))}
    </Stack>
  );
}
