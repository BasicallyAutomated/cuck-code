/**
 * ChatStrip — a thin, sideways-scrolling row of chats to hop between (see ChatStripProps). A named `nav` holding a
 * list of links (navigation, not tabs: each chat is a place), the current one `aria-current="page"` and kept in view.
 * Each link reads as its name, then its description (place, state, news), so a screen reader hears "Fix the test,
 * Alpha, running, new". The marks (the breathing dot, the warning glyph, the blue dot) are decoration beside it.
 */
import { useEffect, useId, useRef, type MouseEvent } from 'react';
import type { ChatStripItem, ChatStripProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { useInRouter } from '../../adapters/router.ts';
import { useRouterLink, type LinkIntentProps } from '../../Link/useRouterLink.ts';
import { LinkBase } from '../../primitives/LinkBase.tsx';
import { ScrollBase } from '../../primitives/ScrollBase.tsx';
import styles from './ChatStrip.module.css';

interface LinkProps {
  readonly item: ChatStripItem;
  readonly current: boolean;
  readonly href: string;
  readonly onClick?: ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined;
  readonly intent?: Partial<LinkIntentProps>;
  readonly onOpen?: ((id: string) => void) | undefined;
}

function ChatStripLink({ item, current, href, onClick, intent, onOpen }: LinkProps) {
  const descriptionId = useId();
  return (
    <LinkBase
      {...intent}
      href={href}
      variant="tab"
      inset
      data-ui="chat-strip-item"
      data-state={item.state}
      data-unseen={item.unseen === true ? '' : undefined}
      aria-current={current ? 'page' : undefined}
      aria-describedby={item.description === undefined ? undefined : descriptionId}
      className={styles['item']}
      onClick={(event) => {
        onOpen?.(item.id);
        onClick?.(event);
      }}
    >
      {item.state === 'running' ? <span className={styles['running']} aria-hidden="true" /> : null}
      {item.state === 'waiting' ? (
        <span className={styles['waiting']}>
          <Icon name="warning" size="sm" />
        </span>
      ) : null}
      <span className={styles['label']}>{item.label}</span>
      {item.context === undefined ? null : (
        <span className={styles['context']} aria-hidden="true">
          {item.context}
        </span>
      )}
      {item.unseen === true ? <span className={styles['unseen']} aria-hidden="true" /> : null}
      {item.description === undefined ? null : (
        // `hidden` keeps it out of the name; aria-describedby still reads a directly referenced node.
        <span id={descriptionId} hidden>
          {item.description}
        </span>
      )}
    </LinkBase>
  );
}

function RouterChatStripLink(props: Omit<LinkProps, 'href' | 'onClick' | 'intent'>) {
  const { href, onClick, intent } = useRouterLink(props.item.to);
  return <ChatStripLink {...props} href={href} onClick={onClick} intent={intent} />;
}

export function ChatStrip({ label, items, currentId = null, onOpen, more }: ChatStripProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const inRouter = useInRouter();

  useEffect(() => {
    const scroller = scrollerRef.current;
    const picked = scroller?.querySelector<HTMLElement>('[aria-current="page"]');
    if (scroller === null || picked === null || picked === undefined) return;
    // Sideways only (never the page): bring the open chat inside the strip's scrollport.
    const box = picked.getBoundingClientRect();
    const port = scroller.getBoundingClientRect();
    if (box.left < port.left) scroller.scrollLeft -= port.left - box.left;
    else if (box.right > port.right) scroller.scrollLeft += box.right - port.right;
  }, [currentId]);

  return (
    <nav aria-label={label} className={styles['chat-strip']} data-ui="chat-strip">
      <ScrollBase ref={scrollerRef} className={styles['scroller']} tabIndex={-1}>
        <ul className={styles['list']}>
          {items.map((item) => {
            const current = item.id === currentId;
            return (
              <li key={item.id} className={styles['entry']}>
                {inRouter ? (
                  <RouterChatStripLink item={item} current={current} onOpen={onOpen} />
                ) : (
                  <ChatStripLink item={item} current={current} href={item.to} onOpen={onOpen} />
                )}
              </li>
            );
          })}
        </ul>
      </ScrollBase>
      {more === undefined ? null : (
        <span className={styles['more']}>
          <Button variant="ghost" size="sm" onClick={more.onPress}>
            {more.label}
          </Button>
        </span>
      )}
    </nav>
  );
}
