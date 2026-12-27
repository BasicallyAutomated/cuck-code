/**
 * CrewPanel — one card per subagent, nested ones indented under the one that started them, the ones waiting on the
 * person first among their siblings' attention (each card says so; the order stays the tree's so nesting reads).
 * Inline beside the transcript on a wide screen; a bottom sheet with one card per row on a phone (`variant`). It can
 * start with the parent-by-request savings line (A5.63, `summary`) when the session named a worker.
 */
import { useMemo } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Sheet } from '@cuckcode/ui/internal/Sheet/Sheet.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import type { CrewSnapshot } from '../adapters/session.ts';
import { crewRows } from '../CrewTree/crewTree.ts';
import { SubagentCard, type SubagentCardProps } from '../SubagentCards/SubagentCard.tsx';
import { workerCount, workerSpendLine } from '../SubagentCards/worker.ts';
import styles from '../SubagentCards/SubagentCards.module.css';

export interface CrewPanelProps extends Pick<SubagentCardProps, 'onAction' | 'onOpen' | 'onMessage' | 'now'> {
  readonly snapshot: CrewSnapshot | null;
  /** `inline`: a list where it is placed; `sheet`: a bottom sheet (`open`, `onOpenChange`). */
  readonly variant: 'inline' | 'sheet';
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Subagents with an action in flight (their buttons wait). */
  readonly busyIds?: ReadonlySet<string>;
  readonly id?: string;
  /**
   * Start with the parent-by-request savings line (when the session named a worker). Default: in the sheet only, which
   * covers the crew bar that carries it on a wide screen; a host that draws the panel without a bar sets it.
   */
  readonly summary?: boolean;
}

export function CrewPanel({
  snapshot,
  variant,
  open = false,
  onOpenChange,
  busyIds,
  id,
  summary = variant === 'sheet',
  ...card
}: CrewPanelProps) {
  const t = useCopy();
  const rows = useMemo(() => crewRows(snapshot?.members ?? []), [snapshot]);
  const list =
    rows.length === 0 ? (
      <Text tone="muted">{t('ui.chat.crew.empty')}</Text>
    ) : (
      <ul className={styles['list']} aria-label={t('ui.chat.crew.label')} data-ui="crew-panel">
        {rows.map((row) => (
          <li key={row.member.subagentId}>
            <SubagentCard
              row={row}
              busy={busyIds?.has(row.member.subagentId) ?? false}
              large={variant === 'sheet'}
              {...card}
            />
          </li>
        ))}
      </ul>
    );
  const spend = summary ? (snapshot?.workerSpend ?? null) : null;
  const body =
    spend === null ? (
      <div id={id}>{list}</div>
    ) : (
      <div id={id} className={styles['with-spend']}>
        <p className={styles['spend']} data-ui="crew-worker-spend">
          <Text size="sm" weight="medium">
            {workerCount(spend)}
          </Text>
          <Text size="sm" tone="muted">
            {workerSpendLine(spend)}
          </Text>
        </p>
        {list}
      </div>
    );
  if (variant === 'inline') return body;
  return (
    <Sheet open={open} onOpenChange={onOpenChange ?? (() => undefined)} title={t('ui.chat.crew.label')} edge="bottom">
      {body}
    </Sheet>
  );
}
