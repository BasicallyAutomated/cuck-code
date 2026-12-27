/**
 * PhoneSession — a coding session laid out for a phone in portrait (A2.38, § Phones in portrait): the host's header,
 * the views' tab row under it (A2.40, UI-SPEC § 9.1: at the top, so it never stacks on the app's bottom tabs, which
 * step aside in a session), and one view at a time (Chat: the progress timeline and the composer; Changes: one file's
 * diff at a time; Terminal: read only, with the key bar; Files: read only; Preview: the project's pages, live; Session:
 * the project's sessions, to switch, start, rename and close; More: the session's tools and statuses; a host lists only
 * the views it has). `crew` (a bar over
 * every view) is still taken, but a host that wants the conversation tall puts those in More (2026-11-26). The
 * view fills its container; while the on-screen keyboard is open it is never taller than the visual viewport shows
 * below its top, so the keyboard never covers the composer.
 */
import { useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { CountBadge } from '@cuckcode/ui/internal/CountBadge/CountBadge.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import type { IconName } from '@cuckcode/ui/internal/types.ts';
import { keyboardOpen, useVisibleBlock } from './useVisualViewport.ts';
import styles from './PhoneSession.module.css';

/** `more`: the session's tools and statuses (the plan, the crew, the supervisor, the openers), out of the chat's way. */
export type PhoneView = 'chat' | 'changes' | 'terminal' | 'files' | 'preview' | 'session' | 'more';

export interface PhoneViewSpec {
  readonly value: PhoneView;
  readonly panel: ReactNode;
  /** A count on the tab (what waits for the person in Chat, changed files in Changes). */
  readonly count?: number;
  readonly countDescription?: CopyText;
}

export interface PhoneSessionProps {
  readonly header?: ReactNode;
  /** Under the header: the crew bar. */
  readonly crew?: ReactNode;
  readonly views: readonly PhoneViewSpec[];
  readonly view: PhoneView;
  readonly onViewChange: (view: PhoneView) => void;
}

const ICONS: Readonly<Record<PhoneView, IconName>> = {
  chat: 'assistant',
  changes: 'diff',
  terminal: 'terminal',
  files: 'folder',
  preview: 'viewing',
  session: 'history',
  more: 'more',
};

export function PhoneSession({ header, crew, views, view, onViewChange }: PhoneSessionProps) {
  const t = useCopy();
  const root = useRef<HTMLDivElement>(null);
  const height = useVisibleBlock(root);
  // Read after the height: each viewport change re-renders through it.
  const typing = height !== null && keyboardOpen();
  const base = useId();
  const current = views.find((spec) => spec.value === view) ?? views[0];
  return (
    <div
      ref={root}
      className={styles['phone']}
      style={(height === null ? {} : { '--_viewport-block': `${String(height)}px` }) as CSSProperties}
      data-keyboard={typing ? '' : undefined}
      data-ui="phone-session"
    >
      {header}
      <div className={styles['tabs']} role="tablist" aria-label={t('ui.chat.phone.views')}>
        {views.map((spec) => {
          const selected = spec.value === current?.value;
          return (
            <Pressable
              key={spec.value}
              appearance="ghost"
              role="tab"
              id={`${base}-tab-${spec.value}`}
              aria-selected={selected}
              aria-controls={`${base}-${spec.value}`}
              className={styles['tab']}
              onClick={() => {
                onViewChange(spec.value);
              }}
            >
              <span className={styles['tab-icon']}>
                <Icon name={ICONS[spec.value]} />
                {spec.count !== undefined && spec.count > 0 ? (
                  <CountBadge
                    count={spec.count}
                    {...(spec.countDescription === undefined ? {} : { description: spec.countDescription })}
                  />
                ) : null}
              </span>
              <span className={styles['tab-label']}>{t(`ui.chat.phone.${spec.value}`)}</span>
            </Pressable>
          );
        })}
      </div>
      {crew}
      <div
        className={styles['view']}
        role="tabpanel"
        id={`${base}-${current?.value ?? 'none'}`}
        aria-labelledby={`${base}-tab-${current?.value ?? 'none'}`}
      >
        {current?.panel}
      </div>
    </div>
  );
}
