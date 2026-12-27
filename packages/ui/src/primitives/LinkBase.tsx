/**
 * LinkBase — the ONLY `<a>` in the app. In-app links (ui/Link, ui/NavItem) pass the router's href and
 * click handler; external links get the external-link policy here, once:
 *  - the policy is the platform's (`toAllowedExternalUrl`, src/lib/external-url.ts — the mirror of Rust's
 *    `is_external_allowed`): http(s) without credentials, and mailto reduced to address + subject + body.
 *    Anything else (javascript:, data:, file:, `https://user:pw@host`, …) renders as inert text, never as an
 *    href; an allowed URL renders its normalized form, so what the link shows is what opens;
 *  - a plain primary click (or Enter) opens it through the platform host (`openExternal`, ./UiProvider/host.ts),
 *    the app's one external path — in the native shell it hands the URL to the OS. The href stays real, so
 *    middle-click, modifier clicks and "copy link" keep working natively;
 *  - http(s): `target="_blank" rel="noopener noreferrer"` (no opener, no referrer for those native paths) and
 *    `externalHint` (the "opens in a new tab" icon and text);
 *  - mailto: opens the mail client, not a tab — no target and no new-tab hint;
 *  - a refused URL is plain text, which must not claim to open anything (no hint either).
 */
import type { AnchorHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { MAILTO_SCHEME } from '../lib/mailto.ts';
import { toAllowedExternalUrl } from '../lib/external-url.ts';
import { cx } from '../lib/cx.ts';
import { useUiHost } from '../UiProvider/host.ts';
import pressable from './pressable.module.css';
import styles from './link-base.module.css';

export interface LinkBaseProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'target' | 'rel'> {
  readonly ref?: Ref<HTMLAnchorElement> | undefined;
  readonly href: string;
  readonly external?: boolean | undefined;
  /** With `external`: content after the children that only a link opening a new tab gets (http/https). */
  readonly externalHint?: ReactNode;
  /** Inset focus ring (links inside scrollers / popups). */
  readonly inset?: boolean | undefined;
  /**
   * `inline`: a text link (accent, underlined). `item` / `tab` / `nav`: a navigation row, tab or rail
   * destination that takes that palette from pressable.module.css (hover, current indicator, touch target),
   * like menu items and tabs.
   */
  readonly variant?: 'inline' | 'item' | 'tab' | 'nav' | undefined;
  readonly 'data-ui'?: string | undefined;
}

/** A click the browser would turn into "open in a new tab/window" or a download: left to the browser. */
const isModified = (event: MouseEvent): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

export function LinkBase({
  ref,
  href,
  external = false,
  externalHint,
  inset = false,
  variant = 'inline',
  'data-ui': ui = 'link',
  className,
  children,
  onClick,
  ...rest
}: LinkBaseProps) {
  const host = useUiHost();
  const classes = cx(
    variant === 'inline' ? styles['link'] : cx(pressable['pressable'], pressable[variant]),
    inset ? pressable['focus-ring-inset'] : pressable['focus-ring'],
    className,
  );
  if (!external) {
    return (
      <a {...rest} ref={ref} href={href} data-ui={ui} className={classes} onClick={onClick}>
        {children}
      </a>
    );
  }
  const allowed = toAllowedExternalUrl(href);
  if (allowed === null) {
    // Refused URL: keep the text, drop the link (a URL-shaped label never becomes a dangerous href).
    return (
      <span className={cx(styles['refused'], className)} data-ui={ui}>
        {children}
      </span>
    );
  }
  const newTab = !allowed.startsWith(MAILTO_SCHEME);
  return (
    <a
      {...rest}
      ref={ref}
      href={allowed}
      data-ui={ui}
      className={classes}
      {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || isModified(event)) return;
        event.preventDefault();
        void host.openExternal(allowed);
      }}
    >
      {children}
      {newTab ? externalHint : null}
    </a>
  );
}
