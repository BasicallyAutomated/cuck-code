/**
 * ContextMeter — a button (UsageRing and the share, "12%"; `header` adds the word "Context") that opens a popover
 * (the library's PopoverSurface) with a DescriptionList: the tokens used of the window, input and output tokens, the
 * cost so far, and a sentence once the window is almost full (the same thresholds as the ring's inks).
 */
import { Popover as BasePopover } from '@base-ui/react/popover';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { LOCALE } from '@cuckcode/ui/internal/strings/locale.ts';
import type { ContextMeterProps, DescriptionItem } from '@cuckcode/ui/internal/types.ts';
import { DescriptionList } from '@cuckcode/ui/internal/DescriptionList/DescriptionList.tsx';
import { PopoverSurface } from '@cuckcode/ui/internal/Popover/Popover.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { UsageRing } from '@cuckcode/ui/internal/UsageRing/UsageRing.tsx';
import { DANGER_AT, WARN_AT } from '@cuckcode/ui/internal/UsageRing/usage.ts';
import { formatCount, formatPercent } from '@cuckcode/ui/internal/Chat/format.ts';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import styles from './ContextMeter.module.css';

const MICROS = 1_000_000;
/** Below this share the meter says "<1%". */
const SMALLEST_SHARE = 0.01;
const currencyFormats = new Map<string, Intl.NumberFormat>();

/** An amount in millionths of `currency`, in the catalog's locale. */
function formatCost(amountMicros: number, currency: string): string {
  const amount = amountMicros / MICROS;
  // Below one unit the fractions are the information ($0.0042); above it, cents are enough ($1.28).
  const places = Math.abs(amount) >= 1 ? 2 : 4;
  const key = `${currency}:${String(places)}`;
  let format = currencyFormats.get(key);
  if (format === undefined) {
    format = new Intl.NumberFormat(LOCALE, { style: 'currency', currency, maximumFractionDigits: places });
    currencyFormats.set(key, format);
  }
  return format.format(amount);
}

export function ContextMeter({
  usedTokens,
  contextWindow,
  inputTokens,
  outputTokens,
  cost,
  placement = 'composer',
}: ContextMeterProps) {
  const t = useCopy();
  const share = contextWindow > 0 ? Math.min(1, Math.max(0, usedTokens / contextWindow)) : 0;
  // A share that rounds to 0% but is not empty reads "<1%": "0%" would say the conversation holds nothing.
  const percent =
    share > 0 && share < SMALLEST_SHARE
      ? t('ui.chat.contextMeter.underOne', { percent: formatPercent(SMALLEST_SHARE) })
      : formatPercent(share);
  const items: DescriptionItem[] = [
    {
      id: 'tokens',
      term: t('ui.chat.contextMeter.tokens'),
      details: t('ui.chat.contextMeter.tokensValue', {
        used: formatCount(usedTokens),
        window: formatCount(contextWindow),
      }),
    },
    ...(inputTokens === undefined
      ? []
      : [{ id: 'input', term: t('ui.chat.contextMeter.input'), details: formatCount(inputTokens) }]),
    ...(outputTokens === undefined
      ? []
      : [{ id: 'output', term: t('ui.chat.contextMeter.output'), details: formatCount(outputTokens) }]),
    ...(cost === undefined || cost === null
      ? []
      : [{ id: 'cost', term: t('ui.chat.contextMeter.cost'), details: formatCost(cost.amountMicros, cost.currency) }]),
  ];
  const note =
    share >= DANGER_AT
      ? t('ui.chat.contextMeter.full')
      : share >= WARN_AT
        ? t('ui.chat.contextMeter.almostFull')
        : null;
  return (
    <span className={styles['context-meter']} data-ui="context-meter">
      <BasePopover.Root>
        <BasePopover.Trigger
          render={
            <Pressable
              appearance="ghost"
              data-ui="pressable"
              aria-label={t('ui.chat.contextMeter.label', { percent })}
              className={cx(styles['trigger'], styles[placement])}
            />
          }
        >
          <UsageRing
            value={usedTokens}
            max={contextWindow}
            label={t('ui.chat.contextMeter.ring', { percent })}
            decorative
          />
          {placement === 'header' ? (
            <span className={styles['word']} aria-hidden="true">
              {t('ui.chat.contextMeter.word')}
            </span>
          ) : null}
          <span className={styles['share']} aria-hidden="true">
            {percent}
          </span>
        </BasePopover.Trigger>
        <PopoverSurface title={t('ui.chat.contextMeter.title')} data-ui="context-meter-details">
          <div className={styles['details']}>
            <UsageRing
              value={usedTokens}
              max={contextWindow}
              size="md"
              label={t('ui.chat.contextMeter.ring', { percent })}
            />
            <DescriptionList items={items} layout="columns" />
            {note === null ? null : <p className={styles['note']}>{note}</p>}
          </div>
        </PopoverSurface>
      </BasePopover.Root>
    </span>
  );
}
