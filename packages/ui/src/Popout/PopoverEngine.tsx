/**
 * PopoverEngine — the core of Popout's popover engine (internal to packages/ui/src): a Base UI Popover.Root whose open state
 * is the caller's (`open`) or its own, the trigger through Base UI's Popover.Trigger (`click`; `hover` with the
 * preset's intent delay, close delay and the safe triangle toward the popup), every close checked against the
 * preset's light-dismiss policy, and the floating panel (PopoutSurface). Popover and Tour are built on it alone, so
 * the app's entry carries only this; Popout (./PopoutPopover.tsx) adds the other triggers, `usePopout()`, the phone
 * sheet, pinning and the overlay stack around it.
 */
import { Popover as BasePopover } from '@base-ui/react/popover';
import { useState, type ReactElement, type ReactNode, type Ref, type RefObject } from 'react';
import type { PositionerAnchor } from '../Overlay/anchor.ts';
import { popoutAllowsClose } from '../Overlay/dismiss.ts';
import type { PopoutConfig } from '../types.ts';
import { PopoutSurface } from './PopoutSurface.tsx';

export interface PopoverEngineProps {
  readonly config: PopoutConfig;
  /** The trigger element Base UI's Trigger renders (a library control that forwards its ref and props). */
  readonly trigger?: ReactElement | undefined;
  readonly triggerRef?: Ref<HTMLButtonElement> | undefined;
  /** More props merged onto the trigger (Popout's gestures). */
  readonly triggerProps?: object | undefined;
  /** Positions it against this instead of the trigger. */
  readonly anchor?: PositionerAnchor | undefined;
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** It opened from its trigger (Popout drops a point an earlier gesture left). */
  readonly onTriggerOpen?: (() => void) | undefined;
  readonly title?: ReactNode;
  readonly label?: string | undefined;
  /** More of the header (Popout: the header slot, Pin) and what follows the body (the footer, the actions). */
  readonly headerEnd?: ReactNode;
  readonly children?: ReactNode;
  readonly after?: ReactNode;
  readonly initialFocus?: RefObject<HTMLElement | null> | undefined;
  readonly finalFocus?: false | undefined;
  readonly depth?: number | undefined;
  readonly popupClassName?: string | undefined;
  readonly roleDescription?: string | undefined;
  readonly labelledBy?: string | undefined;
}

export function PopoverEngine({
  config,
  trigger,
  triggerRef,
  triggerProps,
  anchor,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  onTriggerOpen,
  children,
  ...surface
}: PopoverEngineProps) {
  const [own, setOwn] = useState(defaultOpen);
  const open = openProp ?? own;
  return (
    <BasePopover.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && !popoutAllowsClose(details.reason, config.dismiss)) {
          details.cancel();
          return;
        }
        if (next) onTriggerOpen?.();
        setOwn(next);
        onOpenChange?.(next);
      }}
    >
      {trigger === undefined ? null : (
        <BasePopover.Trigger
          ref={triggerRef}
          render={trigger}
          {...triggerProps}
          {...(config.triggers.includes('hover')
            ? { openOnHover: true, delay: config.hoverDelay, closeDelay: config.hoverCloseDelay }
            : {})}
        />
      )}
      <PopoutSurface config={config} anchor={anchor} {...surface}>
        {children}
      </PopoutSurface>
    </BasePopover.Root>
  );
}
