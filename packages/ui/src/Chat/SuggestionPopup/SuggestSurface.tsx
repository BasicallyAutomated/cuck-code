/**
 * SuggestSurface — the `suggest` Popout preset's engine (internal to packages/ui/src): the positioned popup of an inline
 * completion, behind SuggestionPopup (slash commands, prompts, search operators) and MentionSuggest.
 *
 * Positioned by Base UI's anchor positioning against `anchor` (the field, or the caret through `useCaretAnchor()`),
 * through the Tooltip parts: a controlled root with no trigger, so there is no focus management at all — no focus
 * guards (a Popover's tabbable `aria-hidden` guards fail axe's aria-hidden-focus while the list is open), and the
 * field keeps focus by construction. It prefers the preset's side and flips to the other one when the list does not
 * fit (the list keeps its own height, so a composer at the bottom of a phone gets it above). A press outside the
 * popup closes it.
 */
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { useEffect, useRef, type ReactNode } from 'react';
import type { MentionAnchor } from '../../types.ts';
import { cx } from '../../lib/cx.ts';
import { positionerProps } from '../../Overlay/placement.ts';
import { POPOUT_PRESETS } from '../../Popout/presets.ts';
import motion from '../../primitives/popup-motion.module.css';

const PRESET = POPOUT_PRESETS.suggest;

export interface SuggestSurfaceProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly anchor: MentionAnchor;
  readonly side?: 'top' | 'bottom' | undefined;
  readonly positionerClassName: string | undefined;
  readonly popupClassName: string | undefined;
  readonly 'data-ui'?: string | undefined;
  readonly children: ReactNode;
}

export function SuggestSurface({
  open,
  onClose,
  anchor,
  side = PRESET.placement.side,
  positionerClassName,
  popupClassName,
  'data-ui': ui = PRESET.ui,
  children,
}: SuggestSurfaceProps) {
  const popupRef = useRef<HTMLDivElement>(null);

  // A press outside the popup (the field included: the caller reopens it from the text) closes it.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node && popupRef.current?.contains(target) === true) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, onClose]);

  return (
    <BaseTooltip.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner
          anchor={anchor}
          {...positionerProps({ ...PRESET.placement, side })}
          className={positionerClassName}
        >
          <BaseTooltip.Popup
            ref={popupRef}
            role="presentation"
            className={cx(popupClassName, motion['scale'], motion['exit'])}
            data-ui={ui}
          >
            {children}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
