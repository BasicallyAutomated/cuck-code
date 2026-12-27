/**
 * ProgressTimeline — the phone's chat-first view of a session (A2.38): what the person asked, then each reply's rows
 * in the order they came (./timeline.ts): its reasoning as a collapsed line, each stretch of its words, each tool call
 * as its one-line card, each step as one line with its status in words and shape; what waits for the person is a
 * large PhoneApprovalCard in its place. It stays on the newest entry while the agent works, stops following the moment the person scrolls up, and
 * then offers "Jump to latest".
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { ScrollArea } from '@cuckcode/ui/internal/ScrollArea/ScrollArea.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import type { IconName } from '@cuckcode/ui/internal/types.ts';
import { ThinkingBlock } from '../ThinkingBlock/ThinkingBlock.tsx';
import { ToolCallCard } from '../ToolCallCard/ToolCallCard.tsx';
import type { AgentPartAction } from '../types.ts';
import { PhoneApprovalCard } from './PhoneApprovalCard.tsx';
import { stepIcon, stepLabel } from './stepLabel.ts';
import { toolStatus, type StepStatus, type TimelineEntry } from './timeline.ts';
import styles from './PhoneSession.module.css';

export interface ProgressTimelineProps {
  readonly entries: readonly TimelineEntry[];
  readonly onAction: (action: AgentPartAction) => void;
  readonly onViewDiff?: (path: string) => void;
  /** Draws a stretch of the agent's words (markdown); default plain paragraphs. */
  readonly renderText?: (entry: Extract<TimelineEntry, { kind: 'said' }>) => ReactNode;
  /** Draws a stretch of reasoning (the host's collapsed block); default a ThinkingBlock of its plain text. */
  readonly renderThinking?: (entry: Extract<TimelineEntry, { kind: 'thinking' }>) => ReactNode;
  /** Draws a tool call (the host's card); default a ToolCallCard of its call and result. */
  readonly renderTool?: (entry: Extract<TimelineEntry, { kind: 'tool' }>) => ReactNode;
  /** Draws a reply's folded calls (a host that folds them draws their row); without it none is drawn. */
  readonly renderTools?: (entry: Extract<TimelineEntry, { kind: 'tools' }>) => ReactNode;
  /** Draws a step instead of the one-line row (a subagent chip, say): return `undefined` to keep the row. */
  readonly renderStep?: (entry: Extract<TimelineEntry, { kind: 'step' }>) => ReactNode | undefined;
  /** Draws a compaction divider (the host's words); without it none is drawn. */
  readonly renderCompaction?: (entry: Extract<TimelineEntry, { kind: 'compaction' }>) => ReactNode;
  /** Draws a host's divider entry (the host's words); without it none is drawn. */
  readonly renderDivider?: (entry: Extract<TimelineEntry, { kind: 'divider' }>) => ReactNode;
  /** A message's actions (copy, edit, resend, regenerate, fork…), under the person's words and a reply's last words. */
  readonly renderActions?: (entry: Extract<TimelineEntry, { kind: 'asked' | 'said' }>) => ReactNode;
  readonly busyIds?: ReadonlySet<string>;
}

/** A stretch of reasoning as the kit draws it: collapsed, "Thinking…" while it may still grow, its text inside. */
function PlainThinking({ entry }: { readonly entry: Extract<TimelineEntry, { kind: 'thinking' }> }) {
  const { part, last } = entry.item;
  const status =
    part.durationMs !== undefined
      ? 'complete'
      : last && entry.message.status === 'streaming'
        ? 'streaming'
        : last && entry.message.status === 'stopped'
          ? 'stopped'
          : 'complete';
  return (
    <ThinkingBlock status={status} {...(part.durationMs === undefined ? {} : { durationMs: part.durationMs })}>
      <Text as="p" size="sm" tone="muted" preserveLines>
        {part.text.trim()}
      </Text>
    </ThinkingBlock>
  );
}

/** A tool call as the kit draws it: its name and status on one line, its arguments and result inside. */
function PlainTool({ entry }: { readonly entry: Extract<TimelineEntry, { kind: 'tool' }> }) {
  const { call, result } = entry.item;
  return (
    <ToolCallCard
      name={call.name}
      status={toolStatus(entry.item, entry.message.status === 'streaming')}
      input={call.input}
      {...(result === null ? {} : { output: result.output })}
    />
  );
}

const STATUS_ICON = {
  pending: 'pending',
  running: 'run',
  done: 'success',
  failed: 'error',
  waiting: 'permissionAsk',
  skipped: 'minus',
} as const satisfies Readonly<Record<StepStatus, IconName>>;

/** How close to the bottom still counts as "at the newest entry", in pixels. */
const FOLLOW_SLACK = 24;

export function ProgressTimeline({
  entries,
  onAction,
  onViewDiff,
  renderText,
  renderThinking,
  renderTool,
  renderTools,
  renderActions,
  renderStep,
  renderCompaction,
  renderDivider,
  busyIds,
}: ProgressTimelineProps) {
  const t = useCopy();
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [following, setFollowing] = useState(true);
  const followRef = useRef(true);
  /**
   * Where the view was last put at the newest entry: a scroll event that finds it still there is that move's own, read
   * late (after the entries grew again), never the person scrolling away; null once they moved up from it.
   */
  const pinned = useRef<number | null>(null);

  useLayoutEffect(() => {
    const node = scroller.current;
    if (node === null || !followRef.current) return;
    node.scrollTop = node.scrollHeight;
    pinned.current = node.scrollTop;
  }, [entries]);

  useEffect(() => {
    const node = scroller.current;
    if (node === null) return undefined;
    const onScroll = (): void => {
      const stayed = pinned.current !== null && node.scrollTop >= pinned.current - 1;
      const atEnd = stayed || node.scrollHeight - node.scrollTop - node.clientHeight <= FOLLOW_SLACK;
      if (!atEnd) pinned.current = null;
      followRef.current = atEnd;
      setFollowing(atEnd);
    };
    node.addEventListener('scroll', onScroll, { passive: true });
    // While it follows, the newest entry stays in view when an entry grows (its words drawn in, a card opened) or the
    // timeline's own box shrinks (a plan's bar or a waiting card appearing under it): on opening, the newest reply slid
    // under the plan bar that appeared a moment later (2026-11-29).
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (!followRef.current) return;
            node.scrollTop = node.scrollHeight;
            pinned.current = node.scrollTop;
          });
    observer?.observe(node);
    if (list.current !== null) observer?.observe(list.current);
    return () => {
      node.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, []);

  const draw = (entry: TimelineEntry): ReactNode => {
    switch (entry.kind) {
      case 'asked':
        return (
          <div className={styles['asked']}>
            <Text as="p" preserveLines>
              {entry.text}
            </Text>
            {renderActions?.(entry)}
          </div>
        );
      case 'said':
        return (
          <div className={styles['said']} aria-busy={entry.streaming}>
            {renderText === undefined ? (
              <Text as="p" preserveLines>
                {entry.text}
              </Text>
            ) : (
              renderText(entry)
            )}
            {entry.last ? renderActions?.(entry) : null}
          </div>
        );
      case 'approval':
        return (
          <PhoneApprovalCard
            part={entry.part}
            onAction={onAction}
            busy={busyIds?.has(entry.part.id) ?? false}
            {...(onViewDiff === undefined ? {} : { onViewDiff })}
          />
        );
      case 'compaction':
        return renderCompaction?.(entry) ?? null;
      case 'divider':
        return renderDivider?.(entry) ?? null;
      case 'thinking':
        return renderThinking === undefined ? <PlainThinking entry={entry} /> : renderThinking(entry);
      case 'tool':
        return renderTool === undefined ? <PlainTool entry={entry} /> : renderTool(entry);
      case 'tools':
        return renderTools?.(entry) ?? null;
      case 'step': {
        const custom = renderStep?.(entry);
        if (custom !== undefined) return custom;
        return (
          <div className={styles['step']} data-status={entry.status}>
            <Icon name={stepIcon(entry.part)} />
            <Text size="sm" truncate>
              {stepLabel(entry.part, t)}
            </Text>
            <span className={styles['step-status']} data-status={entry.status}>
              <Icon name={STATUS_ICON[entry.status]} />
              <Text size="sm">{t(`ui.chat.phone.timeline.status.${entry.status}`)}</Text>
            </span>
          </div>
        );
      }
    }
  };

  return (
    <div className={styles['timeline-frame']} data-ui="phone-timeline">
      <ScrollArea ref={scroller} focusable label={t('ui.chat.phone.timeline.label')}>
        <ol ref={list} className={styles['entries']}>
          {entries.map((entry) => (
            <li key={entry.id} data-kind={entry.kind}>
              {draw(entry)}
            </li>
          ))}
        </ol>
      </ScrollArea>
      {following ? null : (
        <div className={styles['jump']}>
          <Button
            variant="secondary"
            icon="arrowDown"
            onClick={() => {
              const node = scroller.current;
              if (node !== null) {
                node.scrollTop = node.scrollHeight;
                pinned.current = node.scrollTop;
              }
              followRef.current = true;
              setFollowing(true);
            }}
          >
            {t('ui.chat.phone.latest')}
          </Button>
        </div>
      )}
    </div>
  );
}
