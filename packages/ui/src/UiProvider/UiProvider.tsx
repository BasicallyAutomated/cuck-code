/**
 * UiProvider — app-wide UI plumbing, mounted once around the app (src/main.tsx):
 *  - Base UI DirectionProvider following `html[dir]` (../lib/direction.ts): logical placements and arrow keys of every
 *    floating part mirror on a right-to-left page;
 *  - Base UI CSPProvider with `disableStyleElements`: Base UI must not inject <style> elements (the CSP has
 *    no 'unsafe-inline' and Tauri's per-request nonce cannot reach React); every style it needs is ours;
 *  - the toast queue (one manager) and its region, the tooltip delay group and the ONE tooltip every Tooltip opens
 *    (../Tooltip/shared.ts: each Tooltip is a detached trigger of it), and the announcer's live
 *    regions — all present from the first commit so screen readers register them before any message;
 *  - the imperative modals `useModal()` and `useConfirm()` ask for (ModalHostGate: nothing loads or renders until
 *    one is asked);
 *  - the host brand's scrollbar strategy for engines without `scrollbar-color` (html[data-scrollbars], read by
 *    styles/scrollbars.css), set in a layout effect so it lands before the first paint;
 *  - the platform host (./host.ts): external links and code copy go through the host's platform adapter
 *    (`host`, else getPlatform()), never a second implementation inside the library;
 *  - the link intent (../Link/link-intent.ts): in-app links report hover, focus and touch to `linkIntent`.
 */
import { CSPProvider } from '@base-ui/react/csp-provider';
import { DirectionProvider } from '@base-ui/react/direction-provider';
import { Toast } from '@base-ui/react/toast';
import { Tooltip } from '@base-ui/react/tooltip';
import { useLayoutEffect } from 'react';
import { kitBrand } from '../adapters/brand.ts';
import type { UiProviderProps } from '../types.ts';
import { AnnouncerRegion } from '../Announcer/Announcer.tsx';
import { ModalHostGate } from '../Modal/ModalHostGate.tsx';
import { toastManager } from '../Toast/manager.ts';
import { ToastRegion } from '../Toast/Toast.tsx';
import { LinkIntentContext } from '../Link/link-intent.ts';
import { useDocumentDirection } from '../lib/direction.ts';
import { platformHost, UiHostContext } from './host.ts';
import { SharedTooltipScope } from '../Tooltip/shared.ts';
import { SharedTooltipRoot } from '../Tooltip/TooltipPopup.tsx';

/** Hover delay before a tooltip opens; once one is open, neighbours open instantly (delay group). */
const TOOLTIP_DELAY_MS = 500;
/** At most this many toasts visible; older ones collapse behind (Base UI limit). */
const TOAST_LIMIT = 3;
const SCROLLBAR_ATTRIBUTE = 'data-scrollbars';

export function UiProvider({ children, host, linkIntent }: UiProviderProps) {
  useLayoutEffect(() => {
    document.documentElement.setAttribute(SCROLLBAR_ATTRIBUTE, kitBrand().scrollbarStrategy);
  }, []);
  const direction = useDocumentDirection();
  return (
    <DirectionProvider direction={direction}>
      <UiHostContext value={host ?? platformHost}>
        <LinkIntentContext value={linkIntent ?? null}>
          <CSPProvider disableStyleElements>
            <Toast.Provider toastManager={toastManager} limit={TOAST_LIMIT}>
              <Tooltip.Provider delay={TOOLTIP_DELAY_MS}>
                <SharedTooltipScope value>
                  {children}
                  <SharedTooltipRoot />
                </SharedTooltipScope>
                <AnnouncerRegion />
                <ToastRegion />
                <ModalHostGate />
              </Tooltip.Provider>
            </Toast.Provider>
          </CSPProvider>
        </LinkIntentContext>
      </UiHostContext>
    </DirectionProvider>
  );
}
