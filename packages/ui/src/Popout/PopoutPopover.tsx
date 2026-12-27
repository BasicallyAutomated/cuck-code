/**
 * PopoutPopover — Popout's popover engine in full (internal to packages/ui/src), around its core (./PopoverEngine.tsx, which
 * Popover and Tour use alone): the open state is the caller's (`open`), a handle's (`usePopout()`), or its own,
 * opened by the preset's triggers:
 *  - `click` and `hover` through Base UI's Popover.Trigger (hover: intent delay, close delay and the safe triangle
 *    toward the popup);
 *  - `focus`, `long-press` and `context` through ./gestures.ts, merged onto the same element;
 *  - `manual`: no trigger; `anchor` or `handle.open(anchor)` says where.
 * A close is checked against the preset's light-dismiss policy (outside press, Escape, focus leaving). On the
 * compact layout a `phone: 'sheet'` preset shows its content in a bottom Sheet instead. A pinnable preset shows
 * Pin: the content moves into a floating, draggable panel or the inline-end dock (./PopoutPanel.tsx, its own lazy
 * chunk) and stays there while the page is used.
 */
import { useRender } from '@base-ui/react/use-render';
import {
  lazy,
  Suspense,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { t } from '../adapters/strings.ts';
import { ModalSurface } from '../Dialog/ModalSurface.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { useLayoutClass } from '../lib/layout-class.ts';
import { toPositionerAnchor, type OverlayAnchor } from '../Overlay/anchor.ts';
import { useOverlayEntry } from '../Overlay/stack.ts';
import { useTriggerGestures } from './gestures.ts';
import { isHandleStore, type PopoutHandle, type PopoutHandleState } from './handle.ts';
import type { PopoutConfig } from '../types.ts';
import { PopoverEngine } from './PopoverEngine.tsx';
import styles from './Popout.module.css';

const PopoutPanel = lazy(() => import('./PopoutPanel.tsx'));

export interface PopoutPopoverProps {
  readonly config: PopoutConfig;
  /** The trigger element (a library control that forwards its ref and props). */
  readonly trigger?: ReactElement | undefined;
  readonly anchor?: OverlayAnchor | undefined;
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly handle?: PopoutHandle | undefined;
  readonly title?: ReactNode;
  readonly label?: string | undefined;
  readonly header?: ReactNode;
  readonly children?: ReactNode;
  readonly footer?: ReactNode;
  readonly actions?: ReactNode;
  readonly initialFocus?: RefObject<HTMLElement | null> | undefined;
  readonly ref?: Ref<PopoutHandle> | undefined;
}

const CLOSED: PopoutHandleState = { open: false, anchor: undefined };
const noSubscribe = (): (() => void) => () => undefined;
const closed = (): PopoutHandleState => CLOSED;

export function PopoutPopover({
  config,
  trigger,
  anchor: anchorProp,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  handle,
  title,
  label,
  header,
  children,
  footer,
  actions,
  initialFocus,
  ref,
}: PopoutPopoverProps) {
  const store = handle !== undefined && isHandleStore(handle) ? handle : null;
  const handleState = useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.getState ?? closed, closed);
  const [own, setOwn] = useState(defaultOpen);
  const [point, setPoint] = useState<OverlayAnchor | undefined>(undefined);
  const [pinned, setPinned] = useState<'float' | 'dock' | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const compact = useLayoutClass() === 'compact';
  const asSheet = compact && config.phone === 'sheet';

  const open = store !== null ? handleState.open : (openProp ?? own);
  const setOpen = (next: boolean): void => {
    if (store !== null) store.setOpen(next);
    else setOwn(next);
    onOpenChange?.(next);
  };
  const openAt = (at?: OverlayAnchor): void => {
    setPoint(at);
    if (store !== null) store.open(at);
    else setOwn(true);
    if (!open) onOpenChange?.(true);
  };
  // No dependency list: the handle is rebuilt each render, so it always acts on the latest state.
  useImperativeHandle(ref, () => ({
    open: openAt,
    close: () => {
      setOpen(false);
    },
    toggle: (at) => {
      if (open) setOpen(false);
      else openAt(at);
    },
    get isOpen() {
      return open;
    },
  }));

  const { depth } = useOverlayEntry(open && !asSheet, 'popout');
  const gestures = useTriggerGestures(config.triggers, config.longPressMs, openAt);
  const clickOrHover = config.triggers.includes('click') || config.triggers.includes('hover');
  const baseTrigger = trigger !== undefined && clickOrHover && !asSheet;
  const anchor = point ?? handleState.anchor ?? anchorProp;

  // A trigger Base UI's Trigger does not own (manual, focus, long-press, context; every trigger on a phone sheet).
  const ownTrigger = useRender({
    render: trigger,
    ref: triggerRef,
    enabled: trigger !== undefined && !baseTrigger,
    props: {
      ...gestures,
      'aria-haspopup': 'dialog',
      'aria-expanded': open,
      ...(asSheet && clickOrHover
        ? {
            onClick: () => {
              openAt();
            },
          }
        : {}),
    },
  });

  // Where it points: a point or box from a gesture or the handle, else the `anchor` prop, else the trigger.
  const given = baseTrigger ? (point ?? anchorProp) : anchor;
  const positioned = given === undefined ? (baseTrigger ? undefined : triggerRef) : toPositionerAnchor(given);
  const canPin = config.pin !== 'none' && !compact;
  const pin = (): void => {
    setPinned(config.pin === 'dock' ? 'dock' : 'float');
    setOpen(false);
  };

  return (
    <>
      {asSheet ? (
        <>
          {ownTrigger}
          <ModalSurface
            open={open}
            onOpenChange={setOpen}
            title={title ?? label ?? ''}
            hideTitle={title === undefined}
            placement="bottom"
            footer={actions}
            data-ui={config.ui}
          >
            {header}
            {children}
            {footer}
          </ModalSurface>
        </>
      ) : (
        <>
          {baseTrigger ? null : ownTrigger}
          <PopoverEngine
            config={config}
            trigger={baseTrigger ? trigger : undefined}
            triggerRef={triggerRef}
            triggerProps={gestures}
            open={open && pinned === null}
            onOpenChange={setOpen}
            // Opened from the trigger: anchored to it, not to a point an earlier gesture left.
            onTriggerOpen={() => {
              setPoint(undefined);
            }}
            anchor={positioned}
            title={title}
            label={label}
            headerEnd={
              header === undefined && !canPin ? undefined : (
                <>
                  {header === undefined ? null : <div className={styles['header-slot']}>{header}</div>}
                  {canPin ? (
                    <IconButton icon="maximize" label={t('ui.popout.pin')} size="sm" tooltip={false} onClick={pin} />
                  ) : null}
                </>
              )
            }
            after={
              <>
                {footer === undefined ? null : <div className={styles['footer']}>{footer}</div>}
                {actions === undefined ? null : <div className={styles['actions']}>{actions}</div>}
              </>
            }
            initialFocus={initialFocus}
            depth={depth}
          >
            {children}
          </PopoverEngine>
        </>
      )}
      {pinned === null ? null : (
        <Suspense fallback={null}>
          <PopoutPanel
            mode={pinned}
            canSwitch={config.pin === 'float-dock'}
            onModeChange={setPinned}
            onClose={() => {
              setPinned(null);
              if (triggerRef.current?.isConnected === true) triggerRef.current.focus();
            }}
            title={title}
            label={label}
            header={header}
            footer={footer}
            actions={actions}
            ui={config.ui}
          >
            {children}
          </PopoutPanel>
        </Suspense>
      )}
    </>
  );
}
