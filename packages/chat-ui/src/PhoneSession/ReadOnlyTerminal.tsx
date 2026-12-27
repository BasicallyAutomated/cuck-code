/**
 * ReadOnlyTerminal — a terminal the phone watches but never types into (A2.38): its output as text (control
 * sequences removed, in the phone's own text size), replayed from the scrollback the realtime channel kept by offset
 * (A1.12) and then live, with the phone key bar below it: Top, Page up, Page down, Latest, Copy. It follows new output
 * until the person scrolls up; Latest follows again.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { ScrollArea } from '@cuckcode/ui/internal/ScrollArea/ScrollArea.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import { useUiHost } from '@cuckcode/ui/internal/UiProvider/host.ts';
import { stripAnsi } from '@cuckcode/ui/internal/Code/OutputLog/ansi.ts';
import type { TerminalSource } from '@cuckcode/ui/internal/types.ts';
import styles from './PhoneSession.module.css';

export interface ReadOnlyTerminalProps {
  /** Names it ("Terminal 1, bash"). */
  readonly label: CopyText;
  /**
   * The scrollback the channel kept, written first, then the live output. Read once: to show another terminal,
   * remount it (`key`).
   */
  readonly initialOutput?: string;
  readonly source?: TerminalSource;
  /** Characters kept (the oldest are dropped past it). */
  readonly limit?: number;
}

const DEFAULT_LIMIT = 200_000;
const FOLLOW_SLACK = 16;

export function ReadOnlyTerminal({ label, initialOutput = '', source, limit = DEFAULT_LIMIT }: ReadOnlyTerminalProps) {
  const t = useCopy();
  const host = useUiHost();
  const [raw, setRaw] = useState(initialOutput);
  const [copied, setCopied] = useState(false);
  const view = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useEffect(() => {
    if (source === undefined) return undefined;
    return source.subscribe((data) => {
      setRaw((was) => {
        const next = was + data;
        return next.length > limit ? next.slice(next.length - limit) : next;
      });
    });
  }, [source, limit]);

  const text = stripAnsi(raw);

  useLayoutEffect(() => {
    const node = view.current;
    if (node !== null && following.current) node.scrollTop = node.scrollHeight;
  }, [text]);

  const scroll = (to: 'top' | 'up' | 'down' | 'latest') => () => {
    const node = view.current;
    if (node === null) return;
    const page = Math.max(node.clientHeight - FOLLOW_SLACK * 2, FOLLOW_SLACK);
    if (to === 'top') node.scrollTop = 0;
    else if (to === 'up') node.scrollTop -= page;
    else if (to === 'down') node.scrollTop += page;
    else node.scrollTop = node.scrollHeight;
    following.current = node.scrollHeight - node.scrollTop - node.clientHeight <= FOLLOW_SLACK;
  };

  return (
    <section className={styles['terminal']} aria-label={t('ui.chat.phone.term.label')} data-ui="phone-terminal">
      <ScrollArea
        ref={view}
        focusable
        label={label}
        onScroll={(event) => {
          const node = event.currentTarget;
          following.current = node.scrollHeight - node.scrollTop - node.clientHeight <= FOLLOW_SLACK;
        }}
      >
        <pre className={styles['terminal-view']}>
          {text === '' ? <Text tone="muted">{t('ui.chat.phone.term.empty')}</Text> : text}
        </pre>
      </ScrollArea>
      <div className={styles['key-bar']} role="toolbar" aria-label={t('ui.chat.phone.term.keys')}>
        <Button size="lg" variant="secondary" onClick={scroll('top')}>
          {t('ui.chat.phone.term.top')}
        </Button>
        <Button size="lg" variant="secondary" icon="arrowUp" onClick={scroll('up')}>
          {t('ui.chat.phone.term.pageUp')}
        </Button>
        <Button size="lg" variant="secondary" icon="arrowDown" onClick={scroll('down')}>
          {t('ui.chat.phone.term.pageDown')}
        </Button>
        <Button size="lg" variant="secondary" onClick={scroll('latest')}>
          {t('ui.chat.phone.term.latest')}
        </Button>
        <Button
          size="lg"
          variant="secondary"
          icon={copied ? 'check' : 'copy'}
          onClick={() => {
            void host.copyText(text).then((ok) => {
              setCopied(ok);
            });
          }}
        >
          {copied ? t('ui.chat.phone.term.copied') : t('ui.chat.phone.term.copy')}
        </Button>
      </div>
    </section>
  );
}
