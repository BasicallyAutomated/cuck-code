/** The Automations panel's words for what the server sends as codes: a trigger's source, a run's wait, outputs. */
import { formatMoney } from '@cuckcode/ui';
import type {
  AutomationOutput,
  CodeTrigger,
  ParkReason,
  QueuedRun,
  TriggerSource,
} from '../../../../api/contract/index.ts';
import { formatCount, formatList, pluralForm } from '../../../../app/shell/index.ts';
import type { useCopy } from '../../../../copy/index.ts';

type Translate = ReturnType<typeof useCopy>;

const usd = (amount: number): string => formatMoney({ amountMinor: Math.round(amount * 100), currency: 'USD' });

export function sourceText(t: Translate, source: TriggerSource): string {
  switch (source.kind) {
    case 'schedule':
      return source.cadence.kind === 'every'
        ? t('code.automations.source.every', { minutes: formatCount(source.cadence.minutes) })
        : t('code.automations.source.daily', { time: source.cadence.atUtc });
    case 'webhook':
      return t('code.automations.source.webhook');
    case 'monitor': {
      const check = source.check;
      if (check.kind === 'url') return t('code.automations.source.url', { target: check.url });
      if (check.kind === 'command') return t('code.automations.source.command', { target: check.command });
      return t('code.automations.source.log', { target: check.path, pattern: check.pattern });
    }
  }
}

export function monitorRule(t: Translate, source: TriggerSource): string | null {
  if (source.kind !== 'monitor') return null;
  return t('code.automations.monitorRule', {
    seconds: formatCount(source.everySeconds),
    failures: formatCount(source.debounce),
  });
}

export const outputsText = (t: Translate, outputs: readonly AutomationOutput[]): string =>
  formatList(
    outputs.map((output) => (output.kind === 'task' ? output.title : t(`code.automations.outputs.${output.kind}`))),
  );

export function parkedText(t: Translate, reason: ParkReason): string {
  if (reason.kind === 'budget') {
    return t('code.automations.parked.budget', { spent: usd(reason.spentUsd), cap: usd(reason.capUsd) });
  }
  return t(`code.automations.parked.${reason.kind}`);
}

/** When a wait ends by itself (a used-up pool or account coming back), else null. */
export function parkedUntil(reason: ParkReason | null): string | null {
  if (reason === null) return null;
  return reason.kind === 'strict_pool_used_up' || reason.kind === 'account_limit' ? reason.until : null;
}

export const healthOf = (trigger: CodeTrigger): 'healthy' | 'failing' | 'unknown' =>
  trigger.healthy === null ? 'unknown' : trigger.healthy ? 'healthy' : 'failing';

export const attemptsText = (t: Translate, count: number): string =>
  t(`code.automations.attempts.${pluralForm(count)}`, { count: formatCount(count) });

export const workText = (t: Translate, run: QueuedRun): string => t(`code.automations.work.${run.work.kind}`);
