/**
 * The one tooltip of the app (P14): UiProvider mounts ONE Base UI Tooltip root, and every Tooltip under it is a
 * detached trigger of that root (`SHARED_TOOLTIP`), handing it its words and side as the payload. A page of icon
 * buttons used to mount a root, a portal and a positioner per button (415 on the settings dialog alone); now each
 * button is its trigger and nothing else until it is hovered or focused. Without UiProvider (a test, a gallery
 * specimen) Tooltip falls back to a root of its own.
 */
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { createContext, use } from 'react';
import type { TooltipProps } from '../types.ts';

export interface TooltipPayload {
  readonly content: TooltipProps['content'];
  readonly side: NonNullable<TooltipProps['side']>;
}

export const SHARED_TOOLTIP = BaseTooltip.createHandle<TooltipPayload>();

/** True under UiProvider, whose shared root (./TooltipPopup.tsx) draws every tooltip. */
export const SharedTooltipScope = createContext(false);
export const useSharedTooltip = (): boolean => use(SharedTooltipScope);
