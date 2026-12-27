/**
 * InviteStatusScreen — the landing of an invitation link (InviteStatusScreenProps): the status's illustration, title
 * and sentence (INVITE_STATUS_SPECS: one entry per kind, so a product changes a state's look in one place), the
 * InviteCard, a notice and the actions, centred on the page colour. A screen is the window's `main` with its h1
 * focused on arrival, like BlockingScreen; `inline` is a framed section.
 */
import { useEffect, useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import type { InviteStatusScreenProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { Illustration } from '../../Illustration/Illustration.tsx';
import { cx } from '../../lib/cx.ts';
import { Text } from '../../Text/Text.tsx';
import { InviteCard } from '../InviteCard/InviteCard.tsx';
import styles from './InviteStatusScreen.module.css';
import { INVITE_STATUS_SPECS } from './specs.ts';

/** The card's heading level under an inline title of each level. */
const CARD_LEVEL = { 2: 3, 3: 4, 4: 4 } as const;

export function InviteStatusScreen({
  status,
  orgName,
  title,
  description,
  invite,
  notice,
  actions = [],
  presentation = 'screen',
  headingLevel = 2,
  busy = false,
}: InviteStatusScreenProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = presentation === 'screen';
  const spec = INVITE_STATUS_SPECS[status];
  const shownTitle = title ?? spec.title(orgName);
  // A screen replaces whatever had focus: start the reading order at its title (again when the status changes).
  useEffect(() => {
    if (screen) heading.current?.focus();
  }, [screen, status]);
  const Root = screen ? 'main' : 'section';
  return (
    <Root
      className={cx(styles['invite-status-screen'], screen ? styles['screen'] : null)}
      data-ui="invite-status-screen"
      aria-busy={busy}
      {...(screen ? {} : { 'aria-label': shownTitle })}
    >
      <div className={styles['body']}>
        <span className={styles['visual']}>
          <Illustration name={spec.illustration} />
        </span>
        <Heading level={screen ? 1 : headingLevel} size="2xl" tabIndex={-1} ref={heading}>
          {shownTitle}
        </Heading>
        <Text size="md" tone="muted">
          {description ?? spec.description(orgName)}
        </Text>
        {invite === undefined ? null : (
          <div className={styles['card']}>
            <InviteCard {...invite} headingLevel={screen ? 2 : CARD_LEVEL[headingLevel]} />
          </div>
        )}
        {notice === undefined ? null : (
          <div className={styles['card']}>
            <Callout tone={notice.tone ?? 'warning'} {...(notice.title === undefined ? {} : { title: notice.title })}>
              {notice.body}
            </Callout>
          </div>
        )}
        {actions.length === 0 ? null : (
          <div className={styles['actions']}>
            <ActionBar actions={actions} label={t('ui.work.inviteStatus.actions')} size="md" align="center" />
          </div>
        )}
      </div>
    </Root>
  );
}
