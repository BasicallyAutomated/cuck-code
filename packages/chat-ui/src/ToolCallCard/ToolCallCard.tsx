/**
 * ToolCallCard — one tool call in a reply. The header is the toggle (Base UI Collapsible; a Pressable with
 * `aria-expanded`): the tool's name as code, its status as an icon AND a word (colour never carries it alone) and
 * the duration. The panel holds the arguments and the result in CodeBlocks (copy, keyboard scrolling and stepwise
 * "Show more" come with them), or the app's rendered result (`children`).
 */
import { Collapsible } from '@base-ui/react/collapsible';
import type { ReactNode } from 'react';
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { ToolCallCardProps, ToolCallStatus } from '@cuckcode/ui/internal/types.ts';
import { formatValue } from '@cuckcode/ui/internal/Chart/format.ts';
import { CodeBlock } from '@cuckcode/ui/internal/CodeBlock/CodeBlock.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import hidden from '@cuckcode/ui/internal/primitives/visually-hidden.module.css';
import { Spinner } from '@cuckcode/ui/internal/Spinner/Spinner.tsx';
import { prettyJson } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from './ToolCallCard.module.css';

const MS_PER_SECOND = 1000;
/** Lines of arguments or result shown before "Show more". */
const COLLAPSED_LINES = 12;
function StatusMark({ status }: { readonly status: ToolCallStatus }) {
  const mark =
    status === 'running' ? <Spinner size="sm" /> : <Icon name={status === 'done' ? 'success' : 'error'} size="sm" />;
  return (
    <span className={cx(styles['status'], styles[status])}>
      {mark}
      {t(`ui.toolCallCard.status.${status}`)}
    </span>
  );
}

function Block({ title, text }: { readonly title: ReactNode; readonly text: string }) {
  const { code, json } = prettyJson(text);
  return (
    <div className={styles['block']}>
      <span className={styles['block-title']}>{title}</span>
      <CodeBlock code={code} collapsedLines={COLLAPSED_LINES} {...(json ? { language: 'json' } : {})}>
        {code}
      </CodeBlock>
    </div>
  );
}

export function ToolCallCard({
  name,
  status,
  input,
  output,
  durationMs,
  children,
  defaultOpen = false,
  open,
  onOpenChange,
}: ToolCallCardProps) {
  return (
    <Collapsible.Root
      className={styles['tool-call-card']}
      data-ui="tool-call-card"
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
        render={<Pressable appearance="ghost" inset data-ui="disclosure" className={styles['header']} />}
      >
        <span className={styles['chevron']}>
          <Icon name="disclosure" size="sm" />
        </span>
        <span className={styles['tool-icon']}>
          <Icon name="tool" size="sm" />
        </span>
        <span className={hidden['visually-hidden']}>{t('ui.toolCallCard.tool')}</span>
        <code className={styles['name']}>{name}</code>
        <StatusMark status={status} />
        {durationMs === undefined ? null : (
          <span className={styles['duration']}>{formatValue(durationMs / MS_PER_SECOND, { kind: 'duration' })}</span>
        )}
      </Collapsible.Trigger>
      <Collapsible.Panel className={styles['panel']}>
        <Block title={t('ui.toolCallCard.input')} text={input} />
        {children !== undefined ? (
          <div className={styles['block']}>
            <span className={styles['block-title']}>{t('ui.toolCallCard.output')}</span>
            {children}
          </div>
        ) : output !== undefined ? (
          <Block title={t('ui.toolCallCard.output')} text={output} />
        ) : null}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
