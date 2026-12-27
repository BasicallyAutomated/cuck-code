/**
 * The details' groups (pure): the reply's own calls by role, in the order a reply makes them (the router, the coding
 * model, the reviewer, the checks …), then each subagent's calls under the subagent. And the plain text the Copy
 * button puts on the clipboard: every field of every call, one line each, under its group.
 */
import type { MessageCall, MessageCallRole, MessageCalls } from '../../api/contract/index.ts';
import type { t as translate } from '../../copy/index.ts';
import { formatCount } from '../shell/format.ts';
import { engineName, formatCallCost } from './summary.ts';

type T = typeof translate;

export const ROLE_ORDER: readonly MessageCallRole[] = [
  'router',
  'decision',
  'coder',
  'engine',
  'reviewer',
  'check',
  'supervisor',
  'summary',
  'memory',
  'knowledge',
  'other',
];

export interface CallGroup {
  readonly key: string;
  /** The role every call of the group plays (a role group), or null (a subagent's: its calls play several). */
  readonly role: MessageCallRole | null;
  readonly subagentId: string | null;
  readonly calls: readonly MessageCall[];
}

export function callGroups(calls: MessageCalls): CallGroup[] {
  const groups: CallGroup[] = [];
  const own = calls.calls.filter((call) => call.subagentId === null);
  for (const role of ROLE_ORDER) {
    const list = own.filter((call) => call.role === role);
    if (list.length > 0) groups.push({ key: `role:${role}`, role, subagentId: null, calls: list });
  }
  const subagents = [...new Set(calls.calls.flatMap((call) => (call.subagentId === null ? [] : [call.subagentId])))];
  for (const subagentId of subagents)
    groups.push({
      key: `subagent:${subagentId}`,
      role: null,
      subagentId,
      calls: calls.calls.filter((call) => call.subagentId === subagentId),
    });
  return groups;
}

export function groupTitle(t: T, group: CallGroup): string {
  return group.role === null
    ? t('messageCalls.details.group.subagent', { id: group.subagentId ?? '' })
    : t(`messageCalls.details.role.${group.role}`);
}

/** The model a call ran on, with what its engine reported when it was an engine's. */
export function modelWords(t: T, call: MessageCall): string {
  if (call.modelName === null) return t('messageCalls.details.noModel');
  return call.engine === null
    ? call.modelName
    : `${call.modelName} (${t('messageCalls.details.engine', { engine: engineName(t, call.engine) })})`;
}

export function hopWords(t: T, call: MessageCall): readonly string[] {
  return call.hops.map((hop) =>
    hop.trigger === null
      ? t('messageCalls.details.used', { model: hop.modelName })
      : t('messageCalls.details.hop', { model: hop.modelName, why: hop.detail ?? hop.trigger }),
  );
}

export function tokenWords(t: T, call: MessageCall): string {
  const main = t('messageCalls.details.tokens', {
    input: formatCount(call.inputTokens),
    output: formatCount(call.outputTokens),
  });
  return call.cacheReadTokens === 0 && call.cacheWriteTokens === 0
    ? main
    : `${main}; ${t('messageCalls.details.cache', {
        read: formatCount(call.cacheReadTokens),
        write: formatCount(call.cacheWriteTokens),
      })}`;
}

export function costWords(t: T, call: MessageCall): string {
  if (call.costUsd !== null) return formatCallCost(call.costUsd);
  return call.costGap === null
    ? t('messageCalls.details.noPriceBare')
    : t('messageCalls.details.noPrice', { gap: call.costGap });
}

export function latencyWords(t: T, call: MessageCall): string {
  return call.latencyMs === null
    ? t('messageCalls.details.none')
    : t('messageCalls.details.latency', { ms: formatCount(call.latencyMs) });
}

export function outcomeWords(t: T, call: MessageCall): string {
  return t(`messageCalls.details.outcome.${call.outcome}`);
}

/** The whole list as plain text (the Copy button): a heading line per group, then one line per call. */
export function callsAsText(t: T, calls: MessageCalls): string {
  const lines: string[] = [t('messageCalls.details.title')];
  if (calls.askedModelId !== null)
    lines.push(
      calls.askedModelId === 'auto'
        ? t('messageCalls.details.askedAuto')
        : t('messageCalls.details.asked', { model: calls.askedModelName ?? calls.askedModelId }),
    );
  if (calls.mismatch !== null && calls.generatedModelName !== null)
    lines.push(
      t('messageCalls.details.mismatch', {
        model: calls.generatedModelName,
        reason: calls.mismatch.reason ?? t('messageCalls.line.noReason'),
      }),
    );
  if (calls.approximate) lines.push(t('messageCalls.details.approximate'));
  const column = (key: 'role' | 'model' | 'account' | 'outcome' | 'tokens' | 'cost' | 'latency' | 'time') =>
    t(`messageCalls.details.column.${key}`);
  for (const group of callGroups(calls)) {
    lines.push('', groupTitle(t, group));
    for (const call of group.calls) {
      const fields = [
        `${column('role')}: ${t(`messageCalls.details.role.${call.role}`)}`,
        `${column('model')}: ${modelWords(t, call)}${call.modelId === null ? '' : ` [${call.modelId}]`}`,
        `${column('account')}: ${call.accountLabel ?? t('messageCalls.details.noAccount')}`,
        `${column('outcome')}: ${outcomeWords(t, call)}${call.reason === null ? '' : ` (${call.reason})`}`,
        ...hopWords(t, call),
        `${column('tokens')}: ${tokenWords(t, call)}`,
        `${column('cost')}: ${costWords(t, call)}`,
        `${column('latency')}: ${latencyWords(t, call)}`,
        `${column('time')}: ${call.at}`,
        ...(call.attribution === 'approximate' ? [t('messageCalls.details.approximateMark')] : []),
      ];
      lines.push(`- ${fields.join(' · ')}`);
    }
  }
  return lines.join('\n');
}
