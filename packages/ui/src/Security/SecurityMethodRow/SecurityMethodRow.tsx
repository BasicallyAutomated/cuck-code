/**
 * SecurityMethodRow — a ListRow (a `div`: it stands alone in a settings section): an IconTile, the method's name with
 * its state as a StatusIndicator badge, what it does, a MetaLine of facts and an ActionBar at the end.
 */
import type { SecurityMethodRowProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { IconTile } from '../../IconTile/IconTile.tsx';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { StatusIndicator } from '../../StatusIndicator/StatusIndicator.tsx';

export function SecurityMethodRow({
  icon,
  title,
  description,
  status,
  meta,
  actions,
  actionsLabel,
}: SecurityMethodRowProps) {
  return (
    <ListRow
      as="div"
      title={title}
      leading={<IconTile icon={icon} tone={status?.tone === 'success' ? 'success' : 'neutral'} />}
      {...(description === undefined ? {} : { description })}
      {...(meta === undefined || meta.length === 0 ? {} : { meta })}
      {...(status === undefined
        ? {}
        : { badges: <StatusIndicator tone={status.tone}>{status.label}</StatusIndicator> })}
      {...(actions === undefined || actions.length === 0
        ? {}
        : {
            trailing: (
              <ActionBar
                actions={actions}
                align="end"
                {...(actionsLabel === undefined ? {} : { label: actionsLabel })}
              />
            ),
          })}
    />
  );
}
