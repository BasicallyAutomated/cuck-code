/**
 * Tooltip — a visual-only hint for a control that already has an accessible name (IconButton passes its
 * label). Hover and keyboard focus open it, Escape closes it; touch users get the same name from the
 * control itself, so no information is hover-only. It is the `tooltip` Popout preset (../Popout/presets.ts) on
 * Base UI's Tooltip, positioned by the shared placement and grouped by the Tooltip.Provider delay group in
 * UiProvider. A tooltip with links or buttons is `<Popout preset="tooltip-rich">`.
 *
 * Under UiProvider every Tooltip is a detached trigger of ONE shared root (./shared.ts): a button mounts its trigger
 * and nothing else. Outside it (a test, a specimen) it has a root of its own.
 */
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { useMemo } from 'react';
import type { TooltipProps } from '../types.ts';
import { TOOLTIP_PRESET } from '../Popout/preset-base.ts';
import { SHARED_TOOLTIP, useSharedTooltip, type TooltipPayload } from './shared.ts';
import { TooltipPopup } from './TooltipPopup.tsx';

export function Tooltip({ content, children, side = TOOLTIP_PRESET.placement.side }: TooltipProps) {
  const shared = useSharedTooltip();
  const payload = useMemo<TooltipPayload>(() => ({ content, side }), [content, side]);
  if (shared) return <BaseTooltip.Trigger handle={SHARED_TOOLTIP} payload={payload} render={children} />;
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <TooltipPopup payload={payload} />
    </BaseTooltip.Root>
  );
}
