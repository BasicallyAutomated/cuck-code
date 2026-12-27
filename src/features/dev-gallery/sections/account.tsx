/** Account and status: the avatar button, navigation actions, status indicators, description lists and Disclosure. */
import { t } from '../../../copy/index.ts';
import {
  Avatar,
  AvatarButton,
  DescriptionList,
  Disclosure,
  Grid,
  Inline,
  NavAction,
  Stack,
  StatusIndicator,
  Text,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from '../gallery.module.css';

const TONES = ['neutral', 'accent', 'success', 'warning', 'danger'] as const;

export function AccountSection() {
  const details = (['owner', 'updated', 'region'] as const).map((key) => ({
    id: key,
    term: t(`gallery.account.terms.${key}`),
    details: t(`gallery.account.details.${key}`),
  }));
  return (
    <GallerySection name="account" title={t('gallery.sections.account')}>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.account.avatarButton')}>
          <Inline gap="3" align="center">
            <AvatarButton
              label={t('gallery.account.avatarButton')}
              avatar={{ initials: t('gallery.account.initials') }}
            />
            <AvatarButton label={t('gallery.account.avatarButton')} avatar={{ icon: 'user' }} size="md" />
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.account.navCaption')}>
          {/* Each placement in its own frame, as in the shell: a rail column and a tab bar. */}
          <Inline gap="4" align="start" wrap>
            <div className={styles['nav-rail']}>
              <NavAction
                placement="rail"
                label={t('gallery.account.navAction')}
                media={
                  <Avatar
                    label={t('gallery.account.avatarButton')}
                    initials={t('gallery.account.initials')}
                    size="sm"
                  />
                }
              />
            </div>
            <div className={styles['nav-tabs']}>
              <NavAction placement="tabs" label={t('gallery.account.navAction')} icon="user" />
            </div>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.account.statusCaption')}>
          <Stack gap="2">
            {TONES.map((tone) => (
              <StatusIndicator key={tone} tone={tone}>
                {t(`gallery.account.statuses.${tone}`)}
              </StatusIndicator>
            ))}
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.account.descriptionCaption')}>
          <Stack gap="4">
            <DescriptionList items={details} />
            <DescriptionList items={details} layout="columns" />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.account.disclosureCaption')}>
          <Disclosure showLabel={t('gallery.account.show')} hideLabel={t('gallery.account.hide')} defaultOpen>
            <Text size="sm" tone="muted">
              {t('gallery.account.hidden')}
            </Text>
          </Disclosure>
        </Specimen>
        {/* @gen:specimens:account */}
      </Grid>
    </GallerySection>
  );
}
