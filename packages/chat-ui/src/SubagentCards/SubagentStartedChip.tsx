/**
 * SubagentStartedChip — "Started 3 subagents" in the parent's transcript (a `subagent_started` part), one chip that
 * expands into the list: each one's role, title and status, a button that opens its transcript.
 */
import { useId, useState } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import { formatCount, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import type { AgentPart } from '../types.ts';
import { ROLE_ICON, STATUS_ICON } from './meta.ts';
import styles from './SubagentCards.module.css';

export interface SubagentStartedChipProps {
  readonly part: Extract<AgentPart, { type: 'subagent_started' }>;
  readonly onOpen: (subagentId: string) => void;
}

export function SubagentStartedChip({ part, onOpen }: SubagentStartedChipProps) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const count = part.subagents.length;
  return (
    <div data-ui="subagent-started">
      <Pressable
        appearance="ghost"
        className={styles['chip-row']}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setOpen((was) => !was);
        }}
      >
        <Icon name="agent" />
        <Text size="sm" weight="medium">
          {t(`ui.chat.crew.started.${pluralForm(count)}`, { count: formatCount(count) })}
        </Text>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} />
      </Pressable>
      <ul id={listId} className={styles['chip-list']} hidden={!open}>
        {part.subagents.map((subagent) => (
          <li key={subagent.subagentId}>
            <Pressable
              appearance="ghost"
              className={styles['chip-row']}
              aria-label={t('ui.chat.crew.action.open', { title: subagent.title })}
              onClick={() => {
                onOpen(subagent.subagentId);
              }}
            >
              <Icon name={ROLE_ICON[subagent.role]} />
              <Text size="sm" truncate>
                {subagent.title}
              </Text>
              <Icon name={STATUS_ICON[subagent.status]} />
              <Text size="sm" tone="muted">
                {t(`ui.chat.crew.status.${subagent.status}`)}
              </Text>
            </Pressable>
          </li>
        ))}
      </ul>
    </div>
  );
}
