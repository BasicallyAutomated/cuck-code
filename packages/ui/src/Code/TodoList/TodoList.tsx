/**
 * TodoList — a coding agent's to-dos as a StepList (props and when to use it: ../../types.ts): the to-do's words as
 * the step's title, its status mapped onto the step statuses (pending → not started, in progress → in progress,
 * completed → done), so each shows an icon and a word and the one in progress is `aria-current="step"`.
 */
import type { PlanTodoStatus } from '../../contract/app-contract.generated.ts';
import type { StepStatus, TodoListProps } from '../../types.ts';
import { StepList } from '../../StepList/StepList.tsx';

const STEP_STATUS: Readonly<Record<PlanTodoStatus, StepStatus>> = {
  pending: 'pending',
  in_progress: 'running',
  completed: 'done',
};

export function TodoList({ label, todos }: TodoListProps) {
  return (
    <StepList
      label={label}
      steps={todos.map((todo) => ({ id: todo.id, title: todo.content, status: STEP_STATUS[todo.status] }))}
    />
  );
}
