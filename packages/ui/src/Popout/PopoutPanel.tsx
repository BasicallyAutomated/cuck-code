/**
 * PopoutPanel — a pinned (torn-off) Popout, its own lazy chunk (internal to packages/ui/src; PopoutPopover loads it when Pin
 * is pressed). Two modes:
 *  - `float`: a floating panel on the drawer layer, dragged by its title bar (pointer) or moved with the arrow keys
 *    on its Move button (Shift: further), kept on screen, mirrored on right-to-left pages;
 *  - `dock`: a SidePanel docked to the inline-end edge, full height.
 * Both are non-modal dialogs: the page stays usable beside them. Focus moves to the title when it opens or switches
 * mode; Close (or Escape, when it is the top overlay) closes it and focus goes back to the popout's trigger.
 *
 * The bar's drag and the panel's Escape are listeners added in effects: the bar is not a control (Move is its
 * keyboard path), so it carries no handlers of an interactive element.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../adapters/strings.ts';
import { Heading } from '../Heading/Heading.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import { isTopOverlay, useOverlayEntry } from '../Overlay/stack.ts';
import { SidePanel } from '../SidePanel/SidePanel.tsx';
import { SidePanelHeader } from '../SidePanelHeader/SidePanelHeader.tsx';
import styles from './PopoutPanel.module.css';

/** Arrow-key step of the Move button (CSS px); Shift moves four steps. */
const KEY_STEP = 16;

export interface PopoutPanelProps {
  readonly mode: 'float' | 'dock';
  /** Float ⇄ dock is offered (the preset's `pin` is `float-dock`). */
  readonly canSwitch: boolean;
  readonly onModeChange: (mode: 'float' | 'dock') => void;
  readonly onClose: () => void;
  readonly title?: ReactNode;
  readonly label?: string | undefined;
  readonly header?: ReactNode;
  readonly children?: ReactNode;
  readonly footer?: ReactNode;
  readonly actions?: ReactNode;
  readonly ui: string;
}

interface Position {
  /** Offset from the viewport's inline-start edge (CSS px). */
  readonly start: number;
  readonly top: number;
}

const clamp = (value: number, max: number): number => Math.max(0, Math.min(value, Math.max(0, max)));

const isRtl = (element: Element): boolean => getComputedStyle(element).direction === 'rtl';

/** Where the panel is now, in logical offsets. */
function positionOf(panel: Element): Position {
  const box = panel.getBoundingClientRect();
  return { start: isRtl(panel) ? window.innerWidth - box.right : box.left, top: box.top };
}

/** `next`, kept on screen. */
function onScreen(panel: Element, next: Position): Position {
  const box = panel.getBoundingClientRect();
  return {
    start: clamp(next.start, window.innerWidth - box.width),
    top: clamp(next.top, window.innerHeight - box.height),
  };
}

export default function PopoutPanel({
  mode,
  canSwitch,
  onModeChange,
  onClose,
  title,
  label,
  header,
  children,
  footer,
  actions,
  ui,
}: PopoutPanelProps) {
  const { id } = useOverlayEntry(true, 'panel');
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef(onClose);
  const [position, setPosition] = useState<Position | null>(null);

  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    headingRef.current?.focus();
  }, [mode]);

  // The dragged position, as custom properties the stylesheet reads (CSSOM: allowed by the CSP).
  useLayoutEffect(() => {
    const node = panelRef.current;
    if (node === null || position === null) return;
    node.style.setProperty('--_start', `${String(position.start)}px`);
    node.style.setProperty('--_top', `${String(position.top)}px`);
  }, [position, mode]);

  // Escape, while focus is in the panel and it is the top overlay.
  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null) return undefined;
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || !isTopOverlay(id)) return;
      event.stopPropagation();
      closeRef.current();
    };
    panel.addEventListener('keydown', onKey);
    return () => {
      panel.removeEventListener('keydown', onKey);
    };
  }, [id, mode]);

  // Dragging the bar (a pointer: mouse, pen or touch). Its buttons stay buttons.
  useEffect(() => {
    const bar = barRef.current;
    const panel = panelRef.current;
    if (bar === null || panel === null) return undefined;
    let drag: { pointer: number; x: number; y: number; from: Position } | null = null;
    const down = (event: PointerEvent): void => {
      if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest('button') !== null) return;
      // Only a real pointer can be captured (a synthetic event's id is no active pointer).
      if (event.isTrusted) bar.setPointerCapture(event.pointerId);
      drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, from: positionOf(panel) };
    };
    const move = (event: PointerEvent): void => {
      if (drag?.pointer !== event.pointerId) return;
      const inline = isRtl(panel) ? -1 : 1;
      setPosition(
        onScreen(panel, {
          start: drag.from.start + (event.clientX - drag.x) * inline,
          top: drag.from.top + event.clientY - drag.y,
        }),
      );
    };
    const end = (): void => {
      drag = null;
    };
    bar.addEventListener('pointerdown', down);
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    return () => {
      bar.removeEventListener('pointerdown', down);
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', end);
      bar.removeEventListener('pointercancel', end);
    };
  }, [mode]);

  const onMoveKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const panel = panelRef.current;
    if (panel === null) return;
    const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    const from = position ?? positionOf(panel);
    const inline = isRtl(panel) ? -1 : 1;
    const delta: Readonly<Partial<Record<string, Position>>> = {
      ArrowLeft: { start: -step * inline, top: 0 },
      ArrowRight: { start: step * inline, top: 0 },
      ArrowUp: { start: 0, top: -step },
      ArrowDown: { start: 0, top: step },
    };
    const by = delta[event.key];
    if (by === undefined) return;
    event.preventDefault();
    setPosition(onScreen(panel, { start: from.start + by.start, top: from.top + by.top }));
  };

  const name = title ?? label;
  const switcher = canSwitch ? (
    <IconButton
      icon={mode === 'float' ? 'splitView' : 'maximize'}
      label={mode === 'float' ? t('ui.popout.dock') : t('ui.popout.float')}
      size="sm"
      onClick={() => {
        onModeChange(mode === 'float' ? 'dock' : 'float');
      }}
    />
  ) : null;

  const panel =
    mode === 'dock' ? (
      <section
        ref={panelRef}
        className={styles['dock']}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        data-ui="popout-panel"
        data-popout={ui}
        data-mode="dock"
      >
        <SidePanel
          label={t('ui.popout.panelBody')}
          header={
            <SidePanelHeader
              title={<span id={titleId}>{name}</span>}
              titleRef={headingRef}
              actions={switcher}
              onClose={onClose}
              closeLabel={t('ui.popout.close')}
            />
          }
        >
          {header}
          {children}
          {footer}
          {actions === undefined ? null : <div className={styles['actions']}>{actions}</div>}
        </SidePanel>
      </section>
    ) : (
      <section
        ref={panelRef}
        className={cx(styles['float'], position !== null && styles['placed'])}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        data-ui="popout-panel"
        data-popout={ui}
        data-mode="float"
      >
        <div ref={barRef} className={styles['bar']}>
          <IconButton icon="dragHandle" label={t('ui.popout.move')} size="sm" tooltip={false} onKeyDown={onMoveKey} />
          <div className={styles['title']}>
            <Heading level={2} size="sm" truncate tabIndex={-1} id={titleId} ref={headingRef}>
              {name}
            </Heading>
          </div>
          {switcher}
          <IconButton icon="close" label={t('ui.popout.close')} size="sm" onClick={onClose} />
        </div>
        {header === undefined ? null : <div className={styles['header']}>{header}</div>}
        <div className={styles['body']}>{children}</div>
        {footer === undefined ? null : <div className={styles['footer']}>{footer}</div>}
        {actions === undefined ? null : <div className={styles['actions']}>{actions}</div>}
      </section>
    );
  return createPortal(panel, document.body);
}
