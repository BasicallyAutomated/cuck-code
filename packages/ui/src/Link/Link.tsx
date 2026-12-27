/**
 * Link — inline text link. In-app paths (from `paths.*`) navigate client-side through the router; with
 * `external`, LinkBase applies the platform's external-URL policy, opens the link through the platform host
 * and — only when the link opens a new tab (http/https, not a refused URL or a mailto) — says so (icon +
 * hidden text). Outside a router (isolated tests, the boot error path) it degrades to a plain document link.
 */
import type { ReactNode } from 'react';
import { useInRouter } from '../adapters/router.ts';
import { t } from '../adapters/strings.ts';
import type { LinkProps, OpenIntent } from '../types.ts';
import { Icon } from '../Icon/Icon.tsx';
import { LinkBase } from '../primitives/LinkBase.tsx';
import hidden from '../primitives/visually-hidden.module.css';
import { useRouterLink } from './useRouterLink.ts';
import styles from './Link.module.css';

interface RouterLinkProps {
  readonly to: string;
  readonly children: ReactNode;
  readonly current: 'page' | undefined;
  readonly openIntent: OpenIntent | undefined;
}

function RouterLink({ to, children, current, openIntent }: RouterLinkProps) {
  const { href, onClick, intent } = useRouterLink(to, openIntent);
  return (
    <LinkBase {...intent} href={href} onClick={onClick} aria-current={current}>
      {children}
    </LinkBase>
  );
}

export function Link({ to, children, external = false, 'aria-current': current, openIntent }: LinkProps) {
  const inRouter = useInRouter();
  if (external) {
    return (
      <LinkBase
        href={to}
        external
        externalHint={
          <>
            <span className={styles['external-mark']}>
              <Icon name="externalLink" size="sm" />
            </span>
            <span className={hidden['visually-hidden']}>{t('ui.link.external')}</span>
          </>
        }
      >
        {children}
      </LinkBase>
    );
  }
  if (!inRouter) {
    return (
      <LinkBase href={to} aria-current={current}>
        {children}
      </LinkBase>
    );
  }
  return (
    <RouterLink to={to} current={current} openIntent={openIntent}>
      {children}
    </RouterLink>
  );
}
