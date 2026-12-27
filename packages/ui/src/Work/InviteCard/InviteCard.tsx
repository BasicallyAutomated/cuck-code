/**
 * InviteCard — one invitation as the invited person sees it (InviteCardProps): an ItemCard with the organisation as
 * its title and avatar, who invited them as what, the project it adds them to, when it expires, a status badge and
 * the answers. The wording is the card's own (`ui.work.inviteCard`); names and roles are data.
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { InviteCardProps, MetaItem } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { initialsOf } from '../../Chat/person.ts';
import { ItemCard } from '../../ItemCard/ItemCard.tsx';

export function InviteCard({
  orgName,
  orgAvatarSrc,
  inviterName,
  roleName,
  projectName = null,
  expiresAt,
  expired = false,
  email,
  status,
  actions,
  headingLevel = 2,
}: InviteCardProps) {
  const meta: MetaItem[] = [
    ...(expiresAt === undefined
      ? []
      : [
          {
            id: 'expires',
            icon: 'clock' as const,
            label: expired ? t('ui.work.inviteCard.expired') : t('ui.work.inviteCard.expires'),
            time: expiresAt,
          },
        ]),
    ...(email === undefined ? [] : [{ id: 'email', icon: 'mail' as const, label: email }]),
  ];
  return (
    <ItemCard
      title={orgName}
      headingLevel={headingLevel}
      avatar={{
        label: orgName as CopyText,
        initials: initialsOf(orgName),
        ...(orgAvatarSrc === undefined ? {} : { src: orgAvatarSrc }),
      }}
      subtitle={t('ui.work.inviteCard.invitedBy', { name: inviterName, role: roleName })}
      {...(projectName === null ? {} : { description: t('ui.work.inviteCard.project', { project: projectName }) })}
      {...(status === undefined
        ? {}
        : { badges: <Badge {...(status.tone === undefined ? {} : { tone: status.tone })}>{status.label}</Badge> })}
      {...(meta.length === 0 ? {} : { meta })}
      {...(actions === undefined ? {} : { actions, actionsLabel: orgName as CopyText })}
    />
  );
}
