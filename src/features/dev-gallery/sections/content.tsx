/**
 * Typography, content components (badges, avatars, keyboard chords, cards, brand mark), every icon and every spot
 * illustration.
 */
import { t } from '../../../copy/index.ts';
import {
  Avatar,
  Badge,
  BrandMark,
  Card,
  Divider,
  Grid,
  Heading,
  ICON_NAMES,
  Icon,
  Illustration,
  Inline,
  isBrandGlyph,
  Kbd,
  Stack,
  Text,
  type IllustrationName,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import styles from '../gallery.module.css';

export function TypographySection() {
  return (
    <GallerySection name="typography" title={t('gallery.sections.typography')}>
      <Stack gap="3">
        <Heading level={3} size="3xl">
          {t('gallery.typography.display')}
        </Heading>
        <Heading level={3} size="lg">
          {t('gallery.typography.subheading')}
        </Heading>
        <Text as="p" size="md">
          {t('gallery.typography.paragraph')}
        </Text>
        <Text as="p" tone="muted">
          {t('gallery.typography.muted')}
        </Text>
        <Text as="p" size="sm" tone="subtle">
          {t('gallery.typography.subtle')}
        </Text>
        <Text as="p" truncate>
          {t('gallery.typography.truncated')}
        </Text>
        <Text as="p" truncate={2}>
          {t('gallery.typography.clamped')}
        </Text>
        <Text as="p" mono>
          {t('gallery.typography.mono')}
        </Text>
        <Text as="p" size="sm" mono preserveLines>
          {t('gallery.typography.preserved')}
        </Text>
        <Inline gap="4" wrap>
          <Text tone="accent" weight="semibold">
            {t('gallery.typography.accent')}
          </Text>
          <Text tone="danger">{t('gallery.typography.danger')}</Text>
          <Text tone="success">{t('gallery.typography.success')}</Text>
          <Text tone="warning">{t('gallery.typography.warning')}</Text>
        </Inline>
      </Stack>
      {/* @gen:specimens:typography */}
    </GallerySection>
  );
}

export function ContentSection() {
  return (
    <GallerySection name="content" title={t('gallery.sections.content')}>
      <Grid gap="6" minColumn="sm">
        <Specimen caption={t('gallery.captions.tones')}>
          <Inline gap="2" wrap>
            <Badge>{t('gallery.content.badgeQueued')}</Badge>
            <Badge tone="accent">{t('gallery.content.badgeNew')}</Badge>
            <Badge tone="warning">{t('gallery.content.badgeBeta')}</Badge>
            <Badge tone="danger">{t('gallery.content.badgeFailed')}</Badge>
            <Badge tone="success">{t('gallery.content.badgeDone')}</Badge>
            <Badge tone="accent">{1250}</Badge>
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.variants')}>
          <Inline gap="2">
            <Avatar label={t('gallery.content.avatarAssistant')} icon="assistant" tone="accent" size="sm" />
            <Avatar label={t('gallery.content.avatarUser')} icon="user" />
            <Avatar
              label={t('gallery.content.avatarTeam')}
              initials={t('gallery.content.initials')}
              tone="success"
              size="lg"
            />
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.captions.shortcuts')}>
          <Stack gap="2">
            <Inline gap="2">
              <Text size="sm">{t('gallery.content.shortcutNewChat')}</Text>
              <Kbd chord="Mod+Shift+O" />
            </Inline>
            <Inline gap="2">
              <Text size="sm">{t('gallery.content.shortcutSearch')}</Text>
              <Kbd chord="Mod+K" />
            </Inline>
            <Inline gap="2">
              <Text size="sm">{t('gallery.content.shortcutSend')}</Text>
              <Kbd chord="Enter" />
            </Inline>
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.content.brandMark')}>
          <Inline gap="3">
            <BrandMark size="sm" />
            <BrandMark size="md" />
            <BrandMark size="lg" />
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.content.cardTitle')}>
          <Card as="article">
            <Text as="p" weight="semibold">
              {t('gallery.content.cardTitle')}
            </Text>
            <Divider />
            <Text as="p" tone="muted" size="sm">
              {t('gallery.content.cardBody')}
            </Text>
          </Card>
        </Specimen>
        {/* @gen:specimens:content */}
      </Grid>
    </GallerySection>
  );
}

/** The contact sheet: every icon name at the three icon sizes (16, 20 and 24 px), brand glyphs marked. */
export function IconsSection() {
  return (
    <GallerySection name="icons" title={t('gallery.sections.icons')}>
      <Text as="p" size="sm" tone="muted">
        {t('gallery.icons.legend')}
      </Text>
      <Grid gap="2" minColumn="sm" as="ul">
        {ICON_NAMES.map((name) => (
          <li key={name} className={styles['icon-cell']} data-brand-glyph={isBrandGlyph(name) ? '' : undefined}>
            <Inline gap="3" align="end">
              <Icon name={name} size="sm" />
              <Icon name={name} size="md" />
              <Icon name={name} size="lg" />
            </Inline>
            <Inline gap="1">
              <Text size="xs" mono tone="muted">
                {name}
              </Text>
              {isBrandGlyph(name) ? <Badge>{t('gallery.icons.brand')}</Badge> : null}
            </Inline>
          </li>
        ))}
      </Grid>
      {/* @gen:specimens:icons */}
    </GallerySection>
  );
}

const ILLUSTRATIONS = ['empty', 'noResults', 'offline', 'welcome'] as const satisfies readonly IllustrationName[];

/** Every spot illustration at its three sizes. */
export function IllustrationsSection() {
  return (
    <GallerySection name="illustrations" title={t('gallery.sections.illustrations')}>
      <Text as="p" size="sm" tone="muted">
        {t('gallery.illustrations.legend')}
      </Text>
      <Grid gap="4" minColumn="md">
        {ILLUSTRATIONS.map((name) => (
          <Specimen key={name} caption={t(`gallery.illustrations.${name}`)}>
            <Inline gap="4" align="end">
              <Illustration name={name} size="sm" />
              <Illustration name={name} />
              {name === 'empty' ? (
                <Illustration name={name} size="lg" label={t('gallery.illustrations.labelled')} />
              ) : (
                <Illustration name={name} size="lg" />
              )}
            </Inline>
          </Specimen>
        ))}
        {/* @gen:specimens:illustrations */}
      </Grid>
    </GallerySection>
  );
}
