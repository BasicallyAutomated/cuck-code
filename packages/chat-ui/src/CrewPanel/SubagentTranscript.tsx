/**
 * SubagentTranscript — a subagent's full transcript, opened from its card or chip: a trail back through its parents
 * to the session (each step a button), and its transcript (the host's view of that session). On a wide screen it
 * sits beside the parent's transcript (`CrewSplit`); on a phone it is a full sheet.
 */
import type { ReactNode } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { Sheet } from '@cuckcode/ui/internal/Sheet/Sheet.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import type { CrewSnapshot } from '../adapters/session.ts';
import { trailOf } from './trail.ts';
import styles from './CrewPanel.module.css';

export interface SubagentTranscriptProps {
  readonly snapshot: CrewSnapshot;
  readonly subagentId: string;
  /** Goes to a step of the trail: a parent subagent's id, or null for the session itself. */
  readonly onNavigate: (subagentId: string | null) => void;
  /** Its transcript (the kit's ChatTranscript over that subagent's session, say). */
  readonly children: ReactNode;
  /** `split`: beside the parent; `sheet`: a full sheet (phones). */
  readonly variant: 'split' | 'sheet';
}

export function SubagentTranscript({ snapshot, subagentId, onNavigate, children, variant }: SubagentTranscriptProps) {
  const t = useCopy();
  const trail = trailOf(snapshot, subagentId);
  const current = trail.at(-1);
  if (current === undefined) return null;
  const parent = trail.at(-2);
  const body = (
    <section className={styles['transcript']} aria-label={t('ui.chat.crew.transcript.label', { title: current.title })}>
      <nav aria-label={t('ui.chat.crew.transcript.trail')}>
        <ol className={styles['trail']}>
          <li>
            <Pressable
              appearance="ghost"
              className={styles['step']}
              onClick={() => {
                onNavigate(null);
              }}
            >
              <Text as="span" size="sm">
                {t('ui.chat.crew.transcript.session')}
              </Text>
            </Pressable>
          </li>
          {trail.map((step) => (
            <li key={step.id}>
              {step.id === current.id ? (
                <Text as="span" size="sm" weight="semibold">
                  <span aria-current="page">{step.title}</span>
                </Text>
              ) : (
                <Pressable
                  appearance="ghost"
                  className={styles['step']}
                  onClick={() => {
                    onNavigate(step.id);
                  }}
                >
                  <Text as="span" size="sm">
                    {step.title}
                  </Text>
                </Pressable>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <div className={styles['body']}>{children}</div>
    </section>
  );
  if (variant === 'split') return body;
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onNavigate(parent?.id ?? null);
      }}
      title={t('ui.chat.crew.transcript.label', { title: current.title })}
      hideTitle
      edge="bottom"
    >
      {body}
    </Sheet>
  );
}

/** The parent's transcript and an open subagent's side by side (wide screens); just the parent's when none is open. */
export function CrewSplit({ parent, open }: { readonly parent: ReactNode; readonly open: ReactNode | null }) {
  return (
    <div className={styles['split']} data-open={open === null ? undefined : ''}>
      <div className={styles['pane']}>{parent}</div>
      {open === null ? null : <div className={styles['pane']}>{open}</div>}
    </div>
  );
}
