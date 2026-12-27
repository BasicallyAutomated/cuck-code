/**
 * The period's totals in one row of tiles: billed cost, the subscription equivalent (shown apart, "not billed"),
 * tokens in and out, cache tokens, calls with the failed and parked ones, and the calls that had no price, counted
 * and never shown as $0.
 */
import type { SpendTotals } from '../../api/contract/index.ts';
import { DashboardGrid, Stack, Text, Tile } from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import { formatCount, pluralForm } from '../shell/index.ts';
import { formatMoney, formatTokens } from './labels.ts';

function Figure({ value, note }: { readonly value: string; readonly note?: string | undefined }) {
  return (
    <Stack gap="1">
      <Text size="xl" weight="semibold">
        {value}
      </Text>
      {note === undefined ? null : (
        <Text size="sm" tone="muted">
          {note}
        </Text>
      )}
    </Stack>
  );
}

export function SpendTotalsRow({ totals }: { readonly totals: SpendTotals }) {
  const t = useCopy();
  return (
    <DashboardGrid aria-label={t('spend.totals.label')}>
      <Tile title={t('spend.totals.billed')} size="sm" headingLevel={3}>
        <Figure
          value={totals.costUsd === null ? t('spend.totals.noPrice') : formatMoney(totals.costUsd)}
          note={
            totals.unpricedCalls === 0
              ? undefined
              : t(`spend.totals.unpriced.${pluralForm(totals.unpricedCalls)}`, {
                  count: formatCount(totals.unpricedCalls),
                  tokens: formatTokens(totals.unpricedTokens),
                })
          }
        />
      </Tile>
      <Tile title={t('spend.totals.equivalent')} size="sm" headingLevel={3}>
        <Figure
          value={totals.equivalentUsd === null ? t('spend.totals.noEquivalent') : formatMoney(totals.equivalentUsd)}
          note={t('spend.totals.notBilled')}
        />
      </Tile>
      <Tile title={t('spend.totals.tokens')} size="sm" headingLevel={3}>
        <Figure
          value={formatTokens(totals.tokensIn + totals.tokensOut)}
          note={t('spend.totals.tokensLine', {
            in: formatTokens(totals.tokensIn),
            out: formatTokens(totals.tokensOut),
            read: formatTokens(totals.cacheRead),
            write: formatTokens(totals.cacheWrite),
          })}
        />
      </Tile>
      <Tile title={t('spend.totals.calls')} size="sm" headingLevel={3}>
        <Figure
          value={formatCount(totals.calls)}
          note={t('spend.totals.callsLine', {
            failed: formatCount(totals.failed),
            parked: formatCount(totals.parked),
          })}
        />
      </Tile>
    </DashboardGrid>
  );
}
