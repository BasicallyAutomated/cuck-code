/**
 * SubagentResultCard — a subagent's result back in the parent (a `subagent_result` part): who it was, done, failed
 * or stopped, what it found (collapsible), its spend and how long it took, and a link to its full transcript.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Disclosure } from '@cuckcode/ui/internal/Disclosure/Disclosure.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import { formatClock } from '@cuckcode/ui/internal/Chat/format.ts';
import type { AgentPart } from '../types.ts';
import { formatUsd } from '../CrewBar/format.ts';
import { ROLE_ICON, STATUS_ICON } from './meta.ts';
import styles from './SubagentCards.module.css';

export interface SubagentResultCardProps {
  readonly part: Extract<AgentPart, { type: 'subagent_result' }>;
  readonly onOpen: (subagentId: string) => void;
}

export function SubagentResultCard({ part, onOpen }: SubagentResultCardProps) {
  const t = useCopy();
  const { subagent } = part;
  const outcome = subagent.status === 'failed' ? 'failed' : subagent.status === 'stopped' ? 'stopped' : 'done';
  const facts: string[] = [];
  if (part.costUsd !== null) facts.push(t('ui.chat.crew.spent', { amount: formatUsd(part.costUsd) }));
  if (part.durationMs !== null) {
    facts.push(t('ui.chat.crew.card.took', { time: formatClock(Math.round(part.durationMs / 1000)) }));
  }
  return (
    <article className={styles['result']} data-ui="subagent-result" data-status={subagent.status}>
      <div className={styles['result-head']}>
        <Icon name={ROLE_ICON[subagent.role]} />
        <Text weight="semibold">{t(`ui.chat.crew.result.${outcome}`, { title: subagent.title })}</Text>
        <Icon name={STATUS_ICON[subagent.status]} />
      </div>
      {facts.length > 0 ? (
        <Text size="sm" tone="muted">
          {facts.join(` ${t('ui.chat.crew.separator')} `)}
        </Text>
      ) : null}
      {part.summary !== '' ? (
        <Disclosure showLabel={t('ui.chat.crew.card.showSummary')} hideLabel={t('ui.chat.crew.card.hideSummary')}>
          <Text as="p" preserveLines>
            {part.summary}
          </Text>
        </Disclosure>
      ) : null}
      <div>
        <Button
          variant="ghost"
          icon="expand"
          onClick={() => {
            onOpen(subagent.subagentId);
          }}
        >
          {t('ui.chat.crew.result.open')}
        </Button>
      </div>
    </article>
  );
}
