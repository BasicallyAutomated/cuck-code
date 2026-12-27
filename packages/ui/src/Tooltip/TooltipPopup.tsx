/** A tooltip's floating part, and the shared root UiProvider mounts once (./shared.ts). */
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { FloatingArrow } from '../FloatingArrow/FloatingArrow.tsx';
import { cx } from '../lib/cx.ts';
import { positionerProps } from '../Overlay/placement.ts';
import { TOOLTIP_PRESET } from '../Popout/preset-base.ts';
import motion from '../primitives/popup-motion.module.css';
import { SHARED_TOOLTIP, type TooltipPayload } from './shared.ts';
import styles from './Tooltip.module.css';

/** A tooltip's floating part, for its payload (the shared root's, or a lone root's). */
export function TooltipPopup({ payload }: { readonly payload: TooltipPayload }) {
  return (
    <BaseTooltip.Portal>
      <BaseTooltip.Positioner
        {...positionerProps({ ...TOOLTIP_PRESET.placement, side: payload.side })}
        className={styles['positioner']}
      >
        <BaseTooltip.Popup className={cx(styles['popup'], motion['scale'], motion['exit'])}>
          {payload.content}
          {TOOLTIP_PRESET.arrow ? <BaseTooltip.Arrow render={<FloatingArrow tone="inverse" />} /> : null}
        </BaseTooltip.Popup>
      </BaseTooltip.Positioner>
    </BaseTooltip.Portal>
  );
}

/** The shared root (UiProvider mounts it once): draws the payload of whichever trigger opened it. */
export function SharedTooltipRoot() {
  return (
    <BaseTooltip.Root handle={SHARED_TOOLTIP}>
      {({ payload }) => (payload === undefined ? null : <TooltipPopup payload={payload} />)}
    </BaseTooltip.Root>
  );
}
