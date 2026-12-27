/**
 * Names on the Spending tab: a group's (a system from its copy key, an unmapped feature by its key, "No project" for
 * the none group, else the server's label), a limit's scope, a bucket's date or hour, money and token counts.
 */
import {
  OTHER_GROUP_PREFIX,
  SPEND_NONE_KEY,
  systemOfGroupKey,
  type SpendGroup,
  type SpendGroupBy,
  type SpendLimit,
  type SpendSystemKey,
} from '../../api/contract/index.ts';
import { LOCALE, t, type CopyText, type PlainCopyKey } from '../../copy/index.ts';
import { formatCount, pluralForm } from '../shell/index.ts';
import type { SpendMetric } from './params.ts';

/**
 * Each system's name: the copy key `SPEND_SYSTEMS` names (src/api/contract/spend-systems.ts › labelKey), spelt out so
 * it is a checked key (tests/unit/spend/labels.test.ts holds the two together).
 */
export const SYSTEM_COPY = {
  'coding-agent': 'spend.systems.codingAgent',
  router: 'spend.systems.router',
  'router-legacy': 'spend.systems.routerLegacy',
  'auto-reviewer': 'spend.systems.autoReviewer',
  'other-checks': 'spend.systems.otherChecks',
  chat: 'spend.systems.chat',
  knowledge: 'spend.systems.knowledge',
  summaries: 'spend.systems.summaries',
  supervisor: 'spend.systems.supervisor',
  memory: 'spend.systems.memory',
  imports: 'spend.systems.imports',
  evaluations: 'spend.systems.evaluations',
  'claude-code': 'spend.systems.claudeCode',
  opencode: 'spend.systems.openCode',
  codex: 'spend.systems.codex',
  other: 'spend.systems.other',
} as const satisfies Readonly<Record<SpendSystemKey, PlainCopyKey>>;

/** Data (a name from the server) as copy, shown as it is. */
export const asCopy = (text: string): CopyText => t('spend.verbatim', { text });

export const systemLabel = (key: SpendSystemKey): CopyText => t(SYSTEM_COPY[key]);

/** A group's name for a report grouped `groupBy`. */
export function groupLabel(groupBy: SpendGroupBy, group: Pick<SpendGroup, 'key' | 'label'>): string {
  if (group.key === SPEND_NONE_KEY) return t(`spend.none.${groupBy}`);
  if (groupBy === 'system') {
    if (group.key.startsWith(OTHER_GROUP_PREFIX)) {
      const feature = group.key.slice(OTHER_GROUP_PREFIX.length);
      return feature === '' ? t('spend.systems.other') : t('spend.systems.otherFeature', { feature });
    }
    const system = systemOfGroupKey(group.key);
    return system === null ? group.label : systemLabel(system);
  }
  return group.label;
}

const usd = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD' });
/** Small amounts (a few cents) keep their cents' fractions. */
const usdSmall = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });

export const formatMoney = (amount: number): string =>
  amount !== 0 && Math.abs(amount) < 1 ? usdSmall.format(amount) : usd.format(amount);

export const formatTokens = (tokens: number): string =>
  tokens < 10_000 ? formatCount(tokens) : compact.format(tokens);

/** The chart format for a metric. */
export const chartFormat = (metric: SpendMetric) =>
  metric === 'tokens' ? ({ kind: 'compact' } as const) : ({ kind: 'currency', currency: 'USD' } as const);

const dayFormat = new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric' });
const hourFormat = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });

export const bucketLabel =
  (bucket: 'hour' | 'day') =>
  (start: string): string => {
    const date = new Date(start);
    return Number.isNaN(date.getTime()) ? start : (bucket === 'hour' ? hourFormat : dayFormat).format(date);
  };

export const formatWhen = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTimeFormat.format(date);
};

/** A limit's scope in words ("Project: Website", "Auto reviewer", "The whole app"). */
export function scopeLabel(
  limit: Pick<SpendLimit, 'scopeKind' | 'scopeId'>,
  nameOf: (kind: 'project' | 'model' | 'account', id: string) => string,
): string {
  if (limit.scopeKind === 'app' || limit.scopeId === null) return t('spend.limits.scope.app');
  if (limit.scopeKind === 'system') {
    const system = systemOfGroupKey(limit.scopeId);
    return t('spend.limits.scopeOf.system', { name: system === null ? limit.scopeId : systemLabel(system) });
  }
  return t(`spend.limits.scopeOf.${limit.scopeKind}`, { name: nameOf(limit.scopeKind, limit.scopeId) });
}

/** A window in words: "15 minutes", "hour", "4 hours". */
export function windowWords(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) {
    const hours = minutes / 60;
    return t(`spend.tripwire.window.hours.${pluralForm(hours)}`, { count: String(hours) });
  }
  return t(`spend.tripwire.window.minutes.${pluralForm(minutes)}`, { count: String(minutes) });
}
