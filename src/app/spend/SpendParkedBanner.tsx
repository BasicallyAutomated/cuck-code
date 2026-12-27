/**
 * The paused banner in a session: when the session's work is parked on a spending limit (GET /v1/spend/parked), it
 * says which limit and how far it got ("Paused: the limit on API server is reached ($20.31 of $20.00 this week)"),
 * when it resets, and offers "Raise limit" (the limit's editor on the Spending tab) and "Resume until the window
 * resets". Its words are the `spendParked` catalog module, which the Code tab loads with its code. Nothing shows while the session is not parked, while that is being asked, or when it cannot be asked:
 * the session's own error path already says why work stopped.
 */
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type { Id } from '../../api/contract/index.ts';
import { Button, Callout, Inline, Stack, Text } from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import { useServices } from '../services.ts';
import { formatMoney, formatTokens, formatWhen } from './labels.ts';
import { spendPath } from './link.ts';
import { spendParkedQuery } from './queries.ts';
import { useResumeSpendLimit } from './use-spend.ts';

export function SpendParkedBanner({ sessionId }: { readonly sessionId: Id }) {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const parked = useQuery(spendParkedQuery(api, sessionId));
  const resume = useResumeSpendLimit();
  const park = parked.data;
  if (park === undefined || park === null) return null;
  const money = park.unit === 'usd';
  const spent = money ? formatMoney(park.spent) : formatTokens(park.spent);
  const amount = money ? formatMoney(park.amount) : formatTokens(park.amount);
  const raise = spendPath({ limit: park.limitId });
  return (
    <section aria-label={t('spendParked.region')} data-ui="spend-parked">
      <Callout tone="warning" icon="warning" title={t('spendParked.title', { scope: park.scopeLabel })}>
        <Stack gap="2">
          <Text as="p">
            {t(`spendParked.line.${park.unit}.${park.window}`, { spent, amount })}{' '}
            {t('spendParked.resets', { when: formatWhen(park.resetsAt) })}
          </Text>
          <Inline gap="2" wrap>
            {raise === null ? null : (
              <Button
                size="sm"
                variant="secondary"
                icon="edit"
                onClick={() => {
                  void navigate(raise);
                }}
              >
                {t('spendParked.raise')}
              </Button>
            )}
            <Button
              size="sm"
              icon="play"
              loading={resume.isPending}
              onClick={() => {
                resume.mutate(park.limitId);
              }}
            >
              {t('spendParked.resume')}
            </Button>
          </Inline>
        </Stack>
      </Callout>
    </section>
  );
}
