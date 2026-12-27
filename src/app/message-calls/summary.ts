/**
 * What the line under a reply says (pure, given the catalog): the model that wrote it, or — when that is not the
 * model the person picked — "ran on GLM 5.3, not your choice Qwen3.8 27B: <why>" first and in the warning tone; then
 * who routed it, who reviewed it, how many calls, what they cost, and whether it is still running or matched by time.
 */
import type { ModelTrailPhrase } from '@cuckcode/chat-ui';
import type { MessageCall, MessageCalls } from '../../api/contract/index.ts';
import { LOCALE, type t as translate } from '../../copy/index.ts';
import { formatCount, formatList, pluralForm } from '../shell/format.ts';

type T = typeof translate;

const usd = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
/** Dollars as the ledger carries them (often fractions of a cent). */
export const formatCallCost = (amount: number): string => usd.format(amount);

/** An outside engine's name (`claude-code` → Claude Code); an unknown one as it came. */
export function engineName(t: T, engine: string): string {
  return engine === 'claude-code'
    ? t('messageCalls.engine.claudeCode')
    : engine === 'opencode'
      ? t('messageCalls.engine.opencode')
      : engine;
}

const answered = (call: MessageCall): boolean => call.outcome === 'ok' || call.outcome === 'fellBack';

/** The reply's own calls (not its subagents'). */
export const ownCalls = (calls: MessageCalls): readonly MessageCall[] =>
  calls.calls.filter((call) => call.subagentId === null);

export function trailPhrases(t: T, calls: MessageCalls): ModelTrailPhrase[] {
  if (calls.calls.length === 0)
    return calls.running
      ? [{ key: 'running', text: t('messageCalls.line.running') }]
      : [{ key: 'none', text: t('messageCalls.line.none') }];
  const own = ownCalls(calls);
  const phrases: ModelTrailPhrase[] = [];
  const generated = calls.generatedModelName;
  const writer = [...own].reverse().find((call) => answered(call) && (call.role === 'coder' || call.role === 'engine'));
  if (generated !== null && calls.mismatch !== null) {
    phrases.push({
      key: 'mismatch',
      tone: 'warning',
      text: t('messageCalls.line.mismatch', {
        model: generated,
        asked: calls.askedModelName ?? calls.askedModelId ?? '',
        reason: calls.mismatch.reason ?? t('messageCalls.line.noReason'),
      }),
    });
  } else if (generated !== null) {
    phrases.push({
      key: 'generated',
      text:
        writer?.engine === null || writer?.engine === undefined
          ? t('messageCalls.line.generated', { model: generated })
          : t('messageCalls.line.onEngine', { model: generated, engine: engineName(t, writer.engine) }),
    });
  }
  const router = own.find((call) => call.role === 'router' && answered(call) && call.modelName !== null);
  if (router?.modelName != null)
    phrases.push({ key: 'router', text: t('messageCalls.line.routedBy', { model: router.modelName }) });
  const reviewers = [
    ...new Set(
      own
        .filter((call) => call.role === 'reviewer' && answered(call))
        .flatMap((call) => (call.modelName === null ? [] : [call.modelName])),
    ),
  ];
  if (reviewers.length > 0)
    phrases.push({ key: 'reviewer', text: t('messageCalls.line.reviewedBy', { models: formatList(reviewers) }) });
  const count = calls.calls.length;
  phrases.push({
    key: 'calls',
    text: t(`messageCalls.line.calls.${pluralForm(count)}`, { count: formatCount(count) }),
  });
  if (calls.costUsd !== null) {
    phrases.push({ key: 'cost', text: t('messageCalls.line.cost', { amount: formatCallCost(calls.costUsd) }) });
    if (calls.unpricedCalls > 0)
      phrases.push({
        key: 'unpriced',
        text: t(`messageCalls.line.unpriced.${pluralForm(calls.unpricedCalls)}`, {
          count: formatCount(calls.unpricedCalls),
        }),
      });
  } else if (calls.unpricedCalls > 0) phrases.push({ key: 'cost', text: t('messageCalls.line.noPrice') });
  if (calls.running) phrases.push({ key: 'running', text: t('messageCalls.line.running') });
  if (calls.approximate) phrases.push({ key: 'approximate', text: t('messageCalls.line.approximate') });
  return phrases;
}
