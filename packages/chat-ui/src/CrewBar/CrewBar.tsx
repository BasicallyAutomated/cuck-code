/**
 * CrewBar — the session's subagents in one line, at the top of the session (A2.7, § Subagents you can see):
 * "4 subagents · 3 working · 1 waiting on you · $0.42 · 4 of 6 allowed". It is the button that opens the crew panel
 * (`aria-expanded` follows `open`). Draws nothing while there are no subagents. When the session's parent named a
 * worker (parent by request, A5.63) the line ends with the closing savings: "Workers spent $0.04; Opus alone ≈ $0.61". The phrases are separate catalog
 * keys drawn with the separator between them; the accessible name joins them with commas.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { formatCount, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import type { CrewSnapshot } from '../adapters/session.ts';
import { crewCounts } from '../CrewTree/crewTree.ts';
import { workerSpendLine } from '../SubagentCards/worker.ts';
import { formatUsd } from './format.ts';
import styles from './CrewBar.module.css';

export interface CrewBarProps {
  readonly snapshot: CrewSnapshot | null;
  /** Whether the crew panel is open (the bar is its toggle). */
  readonly open: boolean;
  readonly onToggle: () => void;
  /** The id of the panel the bar opens, for `aria-controls`. */
  readonly controls?: string;
}

export function CrewBar({ snapshot, open, onToggle, controls }: CrewBarProps) {
  const t = useCopy();
  if (snapshot === null || snapshot.members.length === 0) return null;
  const counts = crewCounts(snapshot);
  const phrases: {
    readonly key: string;
    readonly text: string;
    readonly tone?: 'warning';
    /** A long phrase (the savings line) may wrap on its own on a narrow screen. */
    readonly wrap?: boolean;
  }[] = [
    { key: 'count', text: t(`ui.chat.crew.count.${pluralForm(counts.total)}`, { count: formatCount(counts.total) }) },
  ];
  if (counts.working > 0)
    phrases.push({ key: 'working', text: t('ui.chat.crew.working', { count: formatCount(counts.working) }) });
  if (counts.waitingOnYou > 0) {
    phrases.push({
      key: 'waiting',
      text: t('ui.chat.crew.waiting', { count: formatCount(counts.waitingOnYou) }),
      tone: 'warning',
    });
  }
  if (counts.waitingForMachine > 0) {
    phrases.push({
      key: 'machine',
      text: t(`ui.chat.crew.machine.${pluralForm(counts.waitingForMachine)}`, {
        count: formatCount(counts.waitingForMachine),
      }),
    });
  }
  if (snapshot.costUsd !== null) {
    phrases.push({ key: 'spent', text: t('ui.chat.crew.spent', { amount: formatUsd(snapshot.costUsd) }) });
  }
  if (snapshot.allowed !== null) {
    phrases.push({
      key: 'allowed',
      text: t('ui.chat.crew.allowed', { active: formatCount(counts.active), allowed: formatCount(snapshot.allowed) }),
    });
  }
  const spend = snapshot.workerSpend ?? null;
  if (spend !== null) phrases.push({ key: 'savings', text: workerSpendLine(spend), wrap: true });
  const name = `${phrases.map((phrase) => phrase.text).join(', ')}. ${open ? t('ui.chat.crew.close') : t('ui.chat.crew.open')}`;
  return (
    <Pressable
      appearance="ghost"
      className={styles['bar']}
      aria-expanded={open}
      aria-label={name}
      {...(controls === undefined ? {} : { 'aria-controls': controls })}
      onClick={onToggle}
      data-ui="crew-bar"
    >
      <Icon name="agent" />
      <span className={styles['phrases']}>
        {phrases.map((phrase, index) => (
          <span
            key={phrase.key}
            className={styles['phrase']}
            data-tone={phrase.tone}
            data-wrap={phrase.wrap === true ? '' : undefined}
            data-ui={phrase.key === 'savings' ? 'crew-worker-spend' : undefined}
          >
            {index > 0 ? (
              <span className={styles['separator']} aria-hidden="true">
                {t('ui.chat.crew.separator')}
              </span>
            ) : null}
            {phrase.text}
          </span>
        ))}
      </span>
      <span className={styles['chevron']} data-open={open ? '' : undefined}>
        <Icon name="disclosure" />
      </span>
    </Pressable>
  );
}
