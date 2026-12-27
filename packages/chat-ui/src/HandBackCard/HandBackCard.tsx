/**
 * HandBackCard — a command (or an action) the agent hands back to the person (a `hand_back` part, A2.42): never text
 * to retype. It names the rule that refused it, shows the exact command, and offers two things in one row:
 *
 *  - Run: the one-time approval of exactly this command, then the run (the host calls `runHandBack` with the part's
 *    `command` and `argsHash`; the server refuses anything else, and a second Run). Shown while it is `offered`.
 *  - Copy: the command on the clipboard, through the UiProvider host's one clipboard path (the library's copy
 *    behaviour: inside the click, announced once).
 *
 * After it ran the card is one line: what ran, once, and how it ended; the output stays one tap away.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { CodeBlock } from '@cuckcode/ui/internal/CodeBlock/CodeBlock.tsx';
import { Disclosure } from '@cuckcode/ui/internal/Disclosure/Disclosure.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import { useCopyFeedback } from '@cuckcode/ui/internal/lib/use-copy-feedback.ts';
import type { AgentPart } from '../types.ts';
import styles from './HandBackCard.module.css';

export type HandBackCardPart = Extract<AgentPart, { type: 'hand_back' }>;

export interface HandBackCardProps {
  readonly part: HandBackCardPart;
  /** Run tapped: the host sends exactly `part.command` and `part.argsHash` (null: this host cannot run it; Copy only). */
  readonly onRun: ((part: HandBackCardPart) => void) | null;
  /** While the host's Run request is in flight. */
  readonly running?: boolean;
  /** Its buttons are full touch targets whatever the pointer (the phone's step cards). */
  readonly touch?: boolean;
}

/** Lines of output shown before "Show more". */
const OUTPUT_LINES = 8;

export function HandBackCard({ part, onRun, running = false, touch = false }: HandBackCardProps) {
  const t = useCopy();
  const { state: copyState, copy } = useCopyFeedback({
    copied: t('ui.chat.handBack.copied'),
    failed: t('ui.chat.handBack.copyFailed'),
  });
  const copyButton = (
    <Button
      touch={touch}
      variant="secondary"
      icon={copyState === 'copied' ? 'check' : 'copy'}
      onClick={() => {
        copy(part.command);
      }}
    >
      {copyState === 'copied' ? t('ui.chat.handBack.copied') : t('ui.chat.handBack.copy')}
    </Button>
  );
  if (part.status === 'succeeded' || part.status === 'failed') {
    const exit = part.result?.exitCode ?? null;
    return (
      <article className={styles['card']} data-ui="hand-back" data-status={part.status}>
        <div className={styles['done']}>
          <Icon name={part.status === 'succeeded' ? 'success' : 'error'} />
          <Text weight="semibold">
            {part.status === 'succeeded'
              ? t('ui.chat.handBack.ran')
              : exit === null
                ? t('ui.chat.handBack.couldNotRun')
                : t('ui.chat.handBack.failed', { code: exit })}
          </Text>
          <Text size="sm" tone="muted">
            {t('ui.chat.handBack.once')}
          </Text>
        </div>
        <CodeBlock touch={touch} code={part.command} language="shell">
          {part.command}
        </CodeBlock>
        {part.result !== null && part.result.output !== '' ? (
          <Disclosure
            touch={touch}
            showLabel={t('ui.chat.handBack.showOutput')}
            hideLabel={t('ui.chat.handBack.hideOutput')}
          >
            <CodeBlock touch={touch} code={part.result.output} collapsedLines={OUTPUT_LINES}>
              {part.result.output}
            </CodeBlock>
          </Disclosure>
        ) : null}
      </article>
    );
  }
  const offered = part.status === 'offered';
  return (
    <article className={styles['card']} data-ui="hand-back" data-status={part.status}>
      <div className={styles['head']}>
        <Icon name="terminal" />
        <Text weight="semibold">
          {part.kind === 'approve' ? t('ui.chat.handBack.titleApprove') : t('ui.chat.handBack.titleRun')}
        </Text>
      </div>
      {part.refusal === null ? null : (
        <Text as="p" size="sm" tone="muted">
          {t('ui.chat.handBack.refusedBy', { rule: part.refusal.ruleId })} {part.refusal.rule}
        </Text>
      )}
      <CodeBlock touch={touch} code={part.command} language="shell">
        {part.command}
      </CodeBlock>
      <Text as="p" size="sm">
        {offered
          ? onRun === null
            ? t('ui.chat.handBack.copyOnly')
            : t('ui.chat.handBack.explain')
          : part.status === 'running'
            ? t('ui.chat.handBack.running')
            : t('ui.chat.handBack.expired')}
      </Text>
      <div className={styles['actions']}>
        {offered && onRun !== null ? (
          <Button
            touch={touch}
            variant="primary"
            icon="play"
            loading={running}
            onClick={() => {
              onRun(part);
            }}
          >
            {t('ui.chat.handBack.run')}
          </Button>
        ) : null}
        {copyButton}
      </div>
    </article>
  );
}
