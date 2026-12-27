/**
 * ThinkingBlock — the model's reasoning, collapsed under a summary that is the toggle (Base UI Collapsible: the
 * trigger is a Pressable with `aria-expanded`/`aria-controls`). While it streams, the summary reads "Thinking…"
 * (with how long so far, `elapsedMs`) and the newest line shows under it, so the user sees it is working without
 * opening it (the eye that watches is the reply's own mark beside it: no second one here); the
 * panel is `aria-busy` (never a live region: streamed text is not announced). Once complete the summary says how
 * long it took. The panel holds the app's rendered reasoning (`children`).
 */
import { Collapsible } from '@base-ui/react/collapsible';
import type { ThinkingBlockProps } from '@cuckcode/ui/internal/types.ts';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import { thinkingSummary } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from './ThinkingBlock.module.css';

export function ThinkingBlock({
  status,
  durationMs,
  latestLine,
  elapsedMs,
  children,
  defaultOpen = false,
  open,
  onOpenChange,
}: ThinkingBlockProps) {
  const streaming = status === 'streaming';
  const line = latestLine?.trim() ?? '';
  return (
    <Collapsible.Root
      className={styles['thinking-block']}
      data-ui="thinking-block"
      data-status={status}
      defaultOpen={defaultOpen}
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined
        ? {}
        : {
            onOpenChange: (next: boolean) => {
              onOpenChange(next);
            },
          })}
    >
      <Collapsible.Trigger
        nativeButton
        render={<Pressable appearance="bare" data-ui="disclosure" className={styles['toggle']} />}
      >
        <span className={styles['chevron']}>
          <Icon name="disclosure" size="sm" />
        </span>
        <span className={styles['summary']}>{thinkingSummary(status, durationMs, elapsedMs)}</span>
      </Collapsible.Trigger>
      {streaming && line !== '' ? <p className={styles['latest']}>{line}</p> : null}
      <Collapsible.Panel className={styles['panel']} aria-busy={streaming || undefined}>
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
