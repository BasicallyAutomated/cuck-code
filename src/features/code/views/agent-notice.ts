/**
 * What the agent panel's notice says (../state/agent.ts `AgentNotice`): a card answered after its turn ended, or what
 * a `/model` or `/effort` command set. One wording for the desktop panel and the phone chat.
 */
import { t } from '../../../copy/index.ts';
import type { AgentNotice } from '../state/agent.ts';

export function agentNoticeText(notice: AgentNotice): string {
  switch (notice.kind) {
    case 'cardExpired':
      return t('code.agent.cardExpired');
    case 'modelSet':
      return notice.model === null
        ? t('code.agent.command.modelDefault')
        : t('code.agent.command.modelSet', { model: notice.model });
    case 'effortSet':
      if (notice.effort === 'none') return t('code.agent.command.effortNone');
      return notice.effort === null
        ? t('code.agent.command.effortDefault')
        : t('code.agent.command.effortSet', { effort: t(`code.agent.command.efforts.${notice.effort}`) });
    case 'commandUsage':
      return t('code.agent.command.usage');
    case 'afterTurn':
      return t('code.agent.afterTurn');
  }
}
