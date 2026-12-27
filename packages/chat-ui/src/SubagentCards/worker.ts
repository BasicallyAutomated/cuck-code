/**
 * Parent by request (A5.63): what a worker's card says, and the session's closing savings line. A worker is a
 * subagent whose model its parent named, or that its parent escalated to; the parent decides after each round, so the
 * card says which model (and the words it was asked by, when they differ), which round it is on, the escalation that
 * handed it the task with the parent's written reason, and its tokens. The savings line sets the workers' spend
 * against an estimate of the parent doing the work alone. Pure: the card and the bar read these, and so do the tests.
 */
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import { formatCount, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import type { SubagentEscalation, SubagentWorker, WorkerSpendSummary } from '../types.ts';
import { formatUsd } from '../CrewBar/format.ts';

export interface WorkerLines {
  /** Replaces the routed card's model line: "Worker on Qwen 3.8 Coder (asked as “qwen 3.8”)". */
  readonly model: string;
  /** The card's first fact: "Round 2" (1 for its task, one more for each follow-up its parent sent). */
  readonly round: string;
  /** Beside its spend: "1,204 in · 388 out". */
  readonly tokens: string;
  /** "Took over from qwen3p8-coder: it failed the tests twice", or null when no escalation gave it the task. */
  readonly escalation: string | null;
}

const normal = (text: string): string => text.trim().toLowerCase().replace(/\s+/gu, ' ');

/** The words asked, when they are not already what the card shows (the display name or the model's id). */
function askedDiffers(worker: SubagentWorker): string | null {
  const asked = worker.asked;
  if (asked === null || normal(asked) === '') return null;
  const shown = [worker.displayName, worker.namedModelId].filter((name): name is string => name !== null);
  return shown.some((name) => normal(name) === normal(asked)) ? null : asked.trim();
}

function escalationLine(escalation: SubagentEscalation): string {
  const from =
    escalation.fromModelId ??
    (escalation.fromTier === null ? null : t(`ui.chat.crew.card.worker.tier.${escalation.fromTier}`));
  return from === null
    ? t('ui.chat.crew.card.worker.escalationUnknown', { reason: escalation.reason })
    : t('ui.chat.crew.card.worker.escalation', { from, reason: escalation.reason });
}

/** A worker card's lines; `modelId` is the model its calls ran on (the card's own `modelId`). */
export function workerLines(worker: SubagentWorker, modelId: string | null): WorkerLines {
  const name = worker.displayName ?? worker.namedModelId;
  const asked = askedDiffers(worker);
  let model: string;
  if (name !== null) {
    model =
      asked === null
        ? t('ui.chat.crew.card.worker.named', { model: name })
        : t('ui.chat.crew.card.worker.namedAsked', { model: name, asked });
  } else {
    // Escalated to by tier only: the tier it went to, and the model its calls ran on once one is known.
    const parts: string[] = [];
    if (worker.escalation !== null) {
      const tier = t(`ui.chat.crew.card.worker.tier.${worker.escalation.toTier}`);
      parts.push(t('ui.chat.crew.card.worker.escalatedTier', { tier }));
    }
    if (modelId !== null) parts.push(t('ui.chat.crew.card.model', { model: modelId }));
    model = parts.length === 0 ? t('ui.chat.crew.card.noModel') : parts.join(` ${t('ui.chat.crew.separator')} `);
  }
  return {
    model,
    round: t('ui.chat.crew.card.worker.round', { round: formatCount(worker.rounds) }),
    tokens: t('ui.chat.crew.card.worker.tokens', {
      input: formatCount(worker.tokens.input),
      output: formatCount(worker.tokens.output),
    }),
    escalation: worker.escalation === null ? null : escalationLine(worker.escalation),
  };
}

/** "Workers spent $0.04; claude-opus-5 alone ≈ $0.61" (a floor when a worker call had no known price). */
export function workerSpendLine(spend: WorkerSpendSummary): string {
  const amount = formatUsd(spend.workerCostUsd);
  const workers = spend.unpricedCalls > 0 ? t('ui.chat.crew.workerSpend.floor', { amount }) : amount;
  return spend.parentModelId === null || spend.parentAloneUsd === null
    ? t('ui.chat.crew.workerSpend.noEstimate', { workers })
    : t('ui.chat.crew.workerSpend.line', {
        workers,
        model: spend.parentModelId,
        alone: formatUsd(spend.parentAloneUsd),
      });
}

/** "2 workers": the summary's count. */
export function workerCount(spend: WorkerSpendSummary): string {
  return t(`ui.chat.crew.workerSpend.count.${pluralForm(spend.workers)}`, { count: formatCount(spend.workers) });
}
