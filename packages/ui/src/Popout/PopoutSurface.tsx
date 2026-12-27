/**
 * PopoutSurface — the floating panel of a popover-engine Popout (internal to packages/ui/src; Popover's PopoverSurface is it
 * with the `popover` preset): Base UI Popover's portal, positioner (placement from the preset, anchored to the
 * trigger or to `anchor`), popup (a non-modal `dialog`, always named: by the title, else by `label`), then the
 * header (title, `headerEnd`, Close), the body, `after` and the shared FloatingArrow. It renders inside a Base UI
 * `Popover.Root`. Popout (./PopoutPopover.tsx) fills `headerEnd` (the header slot, Pin) and `after` (footer,
 * actions); Popover and Tour use neither, so the entry carries only this frame.
 */
import { Popover as BasePopover } from '@base-ui/react/popover';
import type { ReactNode, RefObject } from 'react';
import { t } from '../adapters/strings.ts';
import type { PopoutConfig } from '../types.ts';
import { FloatingArrow } from '../FloatingArrow/FloatingArrow.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import type { PositionerAnchor } from '../Overlay/anchor.ts';
import { positionerProps } from '../Overlay/placement.ts';
import motion from '../primitives/popup-motion.module.css';
import styles from './Popout.module.css';

export interface PopoutSurfaceProps {
  readonly config: PopoutConfig;
  /** The visible title (copy or data); it names the popup. */
  readonly title?: ReactNode;
  /** Names the popup when there is no title. */
  readonly label?: string | undefined;
  /** More of the header, before Close (Popout: the header slot and Pin). */
  readonly headerEnd?: ReactNode;
  readonly children?: ReactNode;
  /** After the body (Popout: the footer and the actions). */
  readonly after?: ReactNode;
  readonly anchor?: PositionerAnchor | undefined;
  readonly initialFocus?: RefObject<HTMLElement | null> | undefined;
  /** Where focus goes on close: false leaves it to the caller (default: the preset's `returnFocus`). */
  readonly finalFocus?: false | undefined;
  /** `data-overlay-depth`: its place on the overlay stack (0: not on it). */
  readonly depth?: number | undefined;
  /** A library composite's own popup look, its children unwrapped (internal: public props never take a class). */
  readonly popupClassName?: string | undefined;
  /** Names the popup by this element instead (with `roleDescription`: a tour step says it is part of the tour). */
  readonly labelledBy?: string | undefined;
  readonly roleDescription?: string | undefined;
}

export function PopoutSurface({
  config,
  title,
  label,
  headerEnd,
  children,
  after,
  anchor,
  initialFocus,
  finalFocus,
  depth = 0,
  popupClassName,
  labelledBy,
  roleDescription,
}: PopoutSurfaceProps) {
  const header = title !== undefined || headerEnd !== undefined || config.closeButton;
  return (
    <BasePopover.Portal>
      <BasePopover.Positioner {...positionerProps(config.placement)} anchor={anchor} className={styles['positioner']}>
        <BasePopover.Popup
          className={cx(popupClassName ?? styles['popup'], styles[config.size], motion['scale'], motion['exit'])}
          data-ui={config.ui}
          data-overlay-depth={depth === 0 ? undefined : depth}
          initialFocus={initialFocus ?? config.initialFocus}
          finalFocus={finalFocus ?? config.returnFocus}
          // A dialog needs a name: Base UI wires aria-labelledby to the Title when there is one; without a
          // title the label names the popup (the trigger's, what the user just activated).
          aria-label={title === undefined && labelledBy === undefined ? label : undefined}
          // Only when given: an undefined prop would override the Title's own aria-labelledby.
          {...(labelledBy === undefined
            ? {}
            : { 'aria-labelledby': labelledBy, 'aria-roledescription': roleDescription })}
        >
          {header ? (
            <div className={styles['header']}>
              {title === undefined ? null : <BasePopover.Title className={styles['title']}>{title}</BasePopover.Title>}
              {headerEnd}
              {config.closeButton ? (
                <BasePopover.Close
                  render={<IconButton icon="close" label={t('ui.popover.close')} size="sm" tooltip={false} />}
                />
              ) : null}
            </div>
          ) : null}
          {popupClassName === undefined ? <div className={styles['body']}>{children}</div> : children}
          {after}
          {config.arrow ? <BasePopover.Arrow render={<FloatingArrow tone="raised" />} /> : null}
        </BasePopover.Popup>
      </BasePopover.Positioner>
    </BasePopover.Portal>
  );
}
