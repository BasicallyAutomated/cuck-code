/** A timeline step's one line and icon: copy with the part's own data (a path, a command, a label) in it. */
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import type { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { IconName } from '@cuckcode/ui/internal/types.ts';
import { formatCount, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import type { AgentPart } from '../types.ts';

type Translate = ReturnType<typeof useCopy>;

export function stepIcon(part: AgentPart): IconName {
  switch (part.type) {
    case 'plan':
    case 'plan_step':
      return 'plan';
    case 'file_edit':
    case 'review_hunk':
      return 'diff';
    case 'command':
      return 'terminal';
    case 'test_run':
      return 'test';
    case 'checkpoint':
      return 'checkpoint';
    case 'permission_request':
      return 'permissionAsk';
    case 'subagent_started':
    case 'subagent_result':
      return 'agent';
    case 'question':
    case 'question_batch':
    case 'choice_pick':
      return 'help';
    case 'model_route':
      return 'agent';
    case 'known_unknowns':
      return 'info';
    case 'hand_back':
      return 'terminal';
    case 'hub_approval':
      return 'routeApprovals';
    case 'hub_publish':
      return 'upload';
    case 'steer':
      return 'user';
    case 'peer_message':
      return 'message';
  }
}

export function stepLabel(part: AgentPart, t: Translate): CopyText | string {
  switch (part.type) {
    case 'plan': {
      const done = part.todos.filter((todo) => todo.status === 'completed').length;
      return t(`ui.chat.phone.timeline.plan.${pluralForm(part.todos.length)}`, {
        done: formatCount(done),
        count: formatCount(part.todos.length),
      });
    }
    case 'plan_step':
      return part.title;
    case 'file_edit':
      return t('ui.chat.phone.timeline.edit', { path: part.path });
    case 'review_hunk':
      return t('ui.chat.phone.timeline.edit', { path: part.path });
    case 'command':
      return t('ui.chat.phone.timeline.command', { command: part.command });
    case 'test_run':
      return t('ui.chat.phone.timeline.tests', { command: part.command });
    case 'checkpoint':
      return t('ui.chat.phone.timeline.checkpoint', { label: part.label });
    case 'permission_request':
      return t('ui.chat.phone.timeline.permission', { target: part.target });
    case 'subagent_started':
      return t(`ui.chat.crew.started.${pluralForm(part.subagents.length)}`, {
        count: formatCount(part.subagents.length),
      });
    case 'subagent_result':
      return t(
        `ui.chat.crew.result.${part.subagent.status === 'failed' ? 'failed' : part.subagent.status === 'stopped' ? 'stopped' : 'done'}`,
        { title: part.subagent.title },
      );
    case 'question':
      return part.question;
    case 'question_batch':
      return part.questions.map((question) => question.question).join('; ');
    case 'choice_pick':
      return `${part.question} ${part.option.title}`;
    case 'model_route':
      return `${part.entryId}: ${part.reason}`;
    case 'known_unknowns':
      return part.items.map((item) => item.text).join('; ');
    case 'hand_back':
      return t('ui.chat.phone.timeline.command', { command: part.command });
    // The hub's own words (data), as `model_route` shows its reason.
    case 'hub_approval':
    case 'hub_publish':
      return `${part.organization.name}: ${part.title}`;
    // The person's own words (data).
    case 'steer':
      return part.text;
    // Another agent's words (data), named by the chat that sent them.
    case 'peer_message':
      return `${part.fromTitle}: ${part.text}`;
  }
}
