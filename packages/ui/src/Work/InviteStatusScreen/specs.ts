/**
 * How each InviteStatusScreen status looks and reads by default: its spot illustration, title and sentence (`org` is
 * the organisation's name). One entry per kind, so a product changes a state's look in one place; a caller still
 * overrides one screen's words with `title` / `description`.
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { IllustrationName, InviteStatusKind } from '../../types.ts';

/** How each status looks and reads by default (`{org}` is the organisation's name). */
export const INVITE_STATUS_SPECS: Readonly<
  Record<
    InviteStatusKind,
    {
      readonly illustration: IllustrationName;
      readonly title: (org: string) => CopyText;
      readonly description: (org: string) => CopyText;
    }
  >
> = {
  pending: {
    illustration: 'welcome',
    title: (org) => t('ui.work.inviteStatus.pending.title', { org }),
    description: () => t('ui.work.inviteStatus.pending.description'),
  },
  signedOut: {
    illustration: 'welcome',
    title: (org) => t('ui.work.inviteStatus.signedOut.title', { org }),
    description: () => t('ui.work.inviteStatus.signedOut.description'),
  },
  wrongAccount: {
    illustration: 'welcome',
    title: () => t('ui.work.inviteStatus.wrongAccount.title'),
    description: () => t('ui.work.inviteStatus.wrongAccount.description'),
  },
  alreadyMember: {
    illustration: 'welcome',
    title: (org) => t('ui.work.inviteStatus.alreadyMember.title', { org }),
    description: () => t('ui.work.inviteStatus.alreadyMember.description'),
  },
  joined: {
    illustration: 'welcome',
    title: (org) => t('ui.work.inviteStatus.joined.title', { org }),
    description: () => t('ui.work.inviteStatus.joined.description'),
  },
  declined: {
    illustration: 'empty',
    title: () => t('ui.work.inviteStatus.declined.title'),
    description: (org) => t('ui.work.inviteStatus.declined.description', { org }),
  },
  expired: {
    illustration: 'empty',
    title: () => t('ui.work.inviteStatus.expired.title'),
    description: () => t('ui.work.inviteStatus.expired.description'),
  },
  revoked: {
    illustration: 'empty',
    title: () => t('ui.work.inviteStatus.revoked.title'),
    description: () => t('ui.work.inviteStatus.revoked.description'),
  },
  used: {
    illustration: 'empty',
    title: () => t('ui.work.inviteStatus.used.title'),
    description: () => t('ui.work.inviteStatus.used.description'),
  },
};
