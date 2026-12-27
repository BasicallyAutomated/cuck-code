/**
 * The crew's check plans (A2b.16, § Subagents you can see): for each task of the open session, its risk, why, and
 * which extra checks it runs and skips, with any check a push, a deploy, Full access or the line's proof needs named.
 * Mounted by the crew section under its panel (../crew/CrewSection.tsx); nothing when the session has no plans.
 */
import { Text } from '@cuckcode/ui';
import type { CheckKind, CheckPlanView } from '../../../../api/contract/index.ts';
import { formatList } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { planParts, REQUIRED_BY, topReasons } from './check-budget-model.ts';
import styles from './CheckBudget.module.css';
import { useCheckPlans } from './use-check-budget.ts';

type ByKey = 'push' | 'deploy' | 'fullAccess' | 'proof';

export function CrewCheckLine({ plan }: { readonly plan: CheckPlanView }) {
  const t = useCopy();
  const name = (kind: CheckKind) => t(`checkBudget.kind.${kind}`);
  const parts = planParts(plan);
  const why = topReasons(plan).map((reason) => t(`checkBudget.crew.reason.${reason.code}`, { detail: reason.detail }));
  const runs = parts.runs.map((entry) =>
    entry.requiredBy !== null && REQUIRED_BY.has(entry.requiredBy)
      ? t('checkBudget.crew.required', {
          kind: name(entry.kind),
          by: t(`checkBudget.crew.by.${entry.requiredBy as ByKey}`),
        })
      : name(entry.kind),
  );
  const none = t('checkBudget.crew.none');
  return (
    <div className={styles['crew-item']} data-ui="crew-checks" data-task={plan.taskId} data-risk={plan.risk}>
      <Text size="sm" weight="semibold">
        {`${t(`checkBudget.preset.${plan.preset}`)} · ${t(`checkBudget.crew.risk.${plan.risk}`)}${why.length === 0 ? '' : ` · ${formatList(why)}`}`}
      </Text>
      <Text size="sm" tone="muted">
        {`${t('checkBudget.crew.runs', { kinds: runs.length === 0 ? none : formatList(runs) })} · ${t(
          'checkBudget.crew.skips',
          {
            kinds: parts.skips.length === 0 ? none : formatList(parts.skips.map(name)),
          },
        )}`}
      </Text>
    </div>
  );
}

export function CrewChecks({ projectId, sessionId }: { readonly projectId: string; readonly sessionId: string }) {
  const t = useCopy();
  const plans = useCheckPlans(projectId, sessionId);
  const data = plans.data?.data ?? [];
  if (data.length === 0) return null;
  return (
    <section aria-label={t('checkBudget.crew.label')} data-ui="crew-check-plans">
      <ul className={styles['crew']}>
        {data.map((plan) => (
          <li key={plan.taskId}>
            <CrewCheckLine plan={plan} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export default CrewChecks;
