/**
 * AppTile — one app in a gallery (the props' JSDoc in ../../types.ts says when to use it): an inline, outlined
 * ItemCard whose title links to the app, the description and the caller's meta line under it, badges for a code app
 * and a shared one, and the actions in a More menu named after the app.
 */
import { t } from '../../adapters/strings.ts';
import type { AppTileProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { ItemCard } from '../../ItemCard/ItemCard.tsx';
import { Link } from '../../Link/Link.tsx';

export function AppTile({
  title,
  description,
  kind,
  to,
  meta,
  shared = false,
  actions,
  as = 'li',
  headingLevel = 2,
}: AppTileProps) {
  const shown = title.trim() === '' ? t('ui.appTile.untitled') : title;
  const badges =
    kind === 'code' || shared ? (
      <>
        {kind === 'code' ? <Badge tone="neutral">{t('ui.appTile.code')}</Badge> : null}
        {shared ? <Badge tone="accent">{t('ui.appTile.shared')}</Badge> : null}
      </>
    ) : undefined;
  return (
    <ItemCard
      as={as}
      layout="inline"
      variant="outline"
      icon={kind === 'code' ? 'appCode' : 'routeApps'}
      title={<Link to={to}>{shown}</Link>}
      headingLevel={headingLevel}
      {...(description === undefined || description.trim() === '' ? {} : { description })}
      {...(meta === undefined ? {} : { meta: [{ id: 'meta', label: meta }] })}
      {...(badges === undefined ? {} : { badges })}
      {...(actions === undefined || actions.length === 0
        ? {}
        : { overflow: actions, overflowLabel: t('ui.appTile.actions', { title: shown }) })}
    />
  );
}
