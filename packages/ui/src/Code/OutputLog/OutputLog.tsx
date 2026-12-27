/**
 * OutputLog — a program's output as plain text (the props' JSDoc in ../../types.ts is the API). Engine-free: the
 * escape sequences are removed (./ansi.ts), so it is cheap enough for every card of a chat reply.
 *
 *  - Tail first: output that matters is at the end, so a long log shows its last `collapsedLines` lines, with a
 *    "Show all N lines" button above them (and "Show the last N lines only" to fold it again).
 *  - Streaming: while output arrives the view stays on its newest line, unless the reader scrolled up (it stays
 *    where they are until they scroll back to the end). New output is never announced.
 *  - Copy copies the whole log (not just the lines shown) through the platform host, then announces the result.
 *  - The text sits in a keyboard-scrollable named region (arrow keys scroll it once focused).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { OutputLogProps } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Button } from '../../Button/Button.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { ScrollBase } from '../../primitives/ScrollBase.tsx';
import { useUiHost } from '../../UiProvider/host.ts';
import { stripAnsi } from './ansi.ts';
import styles from './OutputLog.module.css';

/** Lines shown before "Show all" when the caller does not say. */
export const DEFAULT_OUTPUT_LINES = 12;
/** How long the copied state shows before the button returns to "Copy output". */
const COPY_FEEDBACK_MS = 2000;
/** Within this many px of the end, the reader counts as "at the end" (the view keeps following). */
const END_SLACK_PX = 8;

function linesOf(text: string): readonly string[] {
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text;
  return trimmed === '' ? [] : trimmed.split('\n');
}

const plural = (count: number, one: CopyText, other: CopyText): CopyText => (pluralForm(count) === 'one' ? one : other);

export function OutputLog({ label, text, streaming = false, collapsedLines = DEFAULT_OUTPUT_LINES }: OutputLogProps) {
  const host = useUiHost();
  const announce = useAnnounce();
  const plain = useMemo(() => stripAnsi(text), [text]);
  const lines = useMemo(() => linesOf(plain), [plain]);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const step = Math.max(1, collapsedLines);
  const collapsible = lines.length > step;
  const shown = collapsible && !expanded ? lines.slice(-step) : lines;
  const hidden = lines.length - shown.length;

  // Follow the end while streaming (and on first paint), unless the reader has scrolled away from it.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [shown, streaming]);

  useEffect(
    () => () => {
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    },
    [],
  );

  const copy = (): void => {
    // Started inside the click handler (user activation); the result arrives asynchronously.
    void host.copyText(plain).then((ok) => {
      setCopied(ok);
      announce(ok ? t('ui.code.terminal.output.copied') : t('ui.code.terminal.output.copyFailed'));
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => {
        setCopied(false);
      }, COPY_FEEDBACK_MS);
    });
  };

  const count = formatCount(lines.length);
  return (
    <div className={styles['output-log']} data-ui="output-log">
      <div className={styles['toolbar']}>
        {collapsible ? (
          <Button
            variant="ghost"
            size="sm"
            icon={expanded ? 'chevronDown' : 'chevronUp'}
            onClick={() => {
              setExpanded(!expanded);
            }}
          >
            {expanded
              ? plural(
                  step,
                  t('ui.code.terminal.output.showLast.one'),
                  t('ui.code.terminal.output.showLast.other', { count: formatCount(step) }),
                )
              : plural(
                  lines.length,
                  t('ui.code.terminal.output.showAll.one', { count }),
                  t('ui.code.terminal.output.showAll.other', { count }),
                )}
          </Button>
        ) : null}
        {hidden > 0 ? (
          <span className={styles['hidden-count']}>
            {plural(
              hidden,
              t('ui.code.terminal.output.hidden.one', { count: formatCount(hidden) }),
              t('ui.code.terminal.output.hidden.other', { count: formatCount(hidden) }),
            )}
          </span>
        ) : null}
        <span className={styles['copy']}>
          <IconButton
            icon={copied ? 'check' : 'copy'}
            label={copied ? t('ui.code.terminal.output.copied') : t('ui.code.terminal.output.copy')}
            size="sm"
            disabled={plain === ''}
            onClick={copy}
          />
        </span>
      </div>
      <ScrollBase
        ref={scroller}
        regionLabel={label}
        className={styles['scroller']}
        onScroll={(event) => {
          const element = event.currentTarget;
          atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight <= END_SLACK_PX;
        }}
      >
        {lines.length === 0 ? (
          <p className={styles['empty']}>{t('ui.code.terminal.output.empty')}</p>
        ) : (
          <pre className={styles['pre']}>
            <code>{shown.join('\n')}</code>
          </pre>
        )}
      </ScrollBase>
    </div>
  );
}
