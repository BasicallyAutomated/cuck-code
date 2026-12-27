/**
 * HoverCard — an in-app link with a preview card (Base UI PreviewCard): the card opens after a short hover
 * or when the link receives keyboard focus, and closes when the pointer or focus leaves. The trigger is
 * LinkBase (the app's only `<a>`) with the router's href and click handler, so following the link works like
 * any Link. The card is not a dialog and holds no focus of its own: its content repeats what the linked page
 * shows. Positioned like Popover, with the shared FloatingArrow. It is the `hover-card` Popout preset (delays,
 * placement: ../Popout/presets.ts); a hover card for anything that is not a link is `<Popout preset="preview">`.
 */
import { PreviewCard } from '@base-ui/react/preview-card';
import type { ReactElement, ReactNode } from 'react';
import { useInRouter } from '../adapters/router.ts';
import type { HoverCardProps } from '../types.ts';
import { FloatingArrow } from '../FloatingArrow/FloatingArrow.tsx';
import { useRouterLink } from '../Link/useRouterLink.ts';
import { cx } from '../lib/cx.ts';
import { positionerProps } from '../Overlay/placement.ts';
import { POPOUT_PRESETS } from '../Popout/presets.ts';
import { LinkBase } from '../primitives/LinkBase.tsx';
import motion from '../primitives/popup-motion.module.css';
import styles from './HoverCard.module.css';

/** Hover delay before the card opens (focus opens it at once): longer than a tooltip's, it is a bigger surface. */
const PRESET = POPOUT_PRESETS['hover-card'];

function RouterTrigger({ to, children }: { readonly to: string; readonly children: ReactNode }) {
  const { href, onClick, intent } = useRouterLink(to);
  return <Trigger link={<LinkBase {...intent} href={href} onClick={onClick} data-ui="link" />}>{children}</Trigger>;
}

function Trigger({ link, children }: { readonly link: ReactElement; readonly children: ReactNode }) {
  return (
    <PreviewCard.Trigger delay={PRESET.hoverDelay} closeDelay={PRESET.hoverCloseDelay} render={link}>
      {children}
    </PreviewCard.Trigger>
  );
}

export function HoverCard({ to, label, children, side = PRESET.placement.side }: HoverCardProps) {
  const inRouter = useInRouter();
  return (
    <PreviewCard.Root>
      {inRouter ? (
        <RouterTrigger to={to}>{label}</RouterTrigger>
      ) : (
        <Trigger link={<LinkBase href={to} data-ui="link" />}>{label}</Trigger>
      )}
      <PreviewCard.Portal>
        <PreviewCard.Positioner {...positionerProps({ ...PRESET.placement, side })} className={styles['positioner']}>
          <PreviewCard.Popup className={cx(styles['popup'], motion['scale'], motion['exit'])} data-ui={PRESET.ui}>
            {children}
            <PreviewCard.Arrow render={<FloatingArrow tone="raised" />} />
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}
