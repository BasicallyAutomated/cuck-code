/**
 * PasskeyRow — a ListRow: the passkey IconTile, its name with "Synced" (a Badge) when it is, where it lives, a
 * MetaLine (added, last used or never used), and an ActionBar of icon-only Rename / Remove named with the passkey's
 * name ("Remove MacBook Pro"), so each is distinct in a list of controls.
 */
import { t } from '../../adapters/strings.ts';
import type { ActionSpec, MetaItem, PasskeyRowProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { IconTile } from '../../IconTile/IconTile.tsx';
import { ListRow } from '../../ListRow/ListRow.tsx';

export function PasskeyRow({ passkey, onRename, onRemove }: PasskeyRowProps) {
  const { name } = passkey;
  const meta: MetaItem[] = [
    { id: 'added', label: t('ui.passkeyRow.added'), time: passkey.createdAt },
    passkey.lastUsedAt === null
      ? { id: 'used', label: t('ui.passkeyRow.neverUsed') }
      : { id: 'used', label: t('ui.passkeyRow.lastUsed'), time: passkey.lastUsedAt },
  ];
  const actions: ActionSpec[] = [
    ...(onRename === undefined
      ? []
      : [
          {
            id: 'rename',
            label: t('ui.passkeyRow.rename', { name }),
            icon: 'edit' as const,
            iconOnly: true,
            onSelect: () => {
              onRename(passkey.id);
            },
          },
        ]),
    ...(onRemove === undefined
      ? []
      : [
          {
            id: 'remove',
            label: t('ui.passkeyRow.remove', { name }),
            icon: 'trash' as const,
            iconOnly: true,
            onSelect: () => {
              onRemove(passkey.id);
            },
          },
        ]),
  ];
  return (
    <ListRow
      title={name}
      leading={<IconTile icon="passkey" />}
      meta={meta}
      {...(passkey.authenticator === null ? {} : { description: passkey.authenticator })}
      {...(passkey.synced ? { badges: <Badge tone="success">{t('ui.passkeyRow.synced')}</Badge> } : {})}
      {...(actions.length === 0
        ? {}
        : {
            trailing: <ActionBar label={t('ui.passkeyRow.actions', { name })} actions={actions} align="end" />,
          })}
    />
  );
}
