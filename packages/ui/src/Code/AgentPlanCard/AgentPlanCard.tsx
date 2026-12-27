/**
 * AgentPlanCard — the agent's plan for the turn (a `plan` part; props: ../../types.ts): a PartCard whose status says how
 * far it got ("2 of 5 done", or "Done" once every to-do is), with the TodoList as its body. A plan has no actions.
 */
import { t } from '../../adapters/strings.ts';
import type { AgentPlanCardProps, StatusSpec } from '../../types.ts';
import { formatCount } from '../../lib/count.ts';
import { PartCard } from '../PartCard/PartCard.tsx';
import { TodoList } from '../TodoList/TodoList.tsx';

function planStatus(done: number, total: number): StatusSpec {
  if (total > 0 && done === total) return { tone: 'success', label: t('ui.code.parts.plan.complete') };
  return {
    tone: done > 0 ? 'accent' : 'neutral',
    label: t('ui.code.parts.plan.progress', { done: formatCount(done), total: formatCount(total) }),
  };
}

export function AgentPlanCard({ part }: AgentPlanCardProps) {
  const done = part.todos.filter((todo) => todo.status === 'completed').length;
  return (
    <PartCard icon="plan" kind={t('ui.code.parts.kind.plan')} status={planStatus(done, part.todos.length)}>
      {part.todos.length === 0 ? null : <TodoList label={t('ui.code.parts.plan.list')} todos={part.todos} />}
    </PartCard>
  );
}
