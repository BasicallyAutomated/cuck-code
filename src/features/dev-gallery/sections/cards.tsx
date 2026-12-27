/**
 * The "Cards" gallery section, made by pnpm new:component --section cards: the parts every library card is built
 * from (CardHeader, ActionBar), shown inside a Card.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { ActionBar, Badge, Card, CardHeader } from '@cuckcode/ui';

const noop = (): void => undefined;

export function CardsSection() {
  return (
    <GallerySection name="cards" title={t('gallery.cards.title')}>
      <Specimen caption={t('gallery.cards.cardHeader.caption')}>
        <Card>
          <CardHeader
            eyebrow={t('gallery.cards.cardHeader.eyebrow')}
            title={t('gallery.cards.cardHeader.title')}
            subtitle={t('gallery.cards.cardHeader.subtitle')}
            badges={<Badge tone="warning">{t('gallery.cards.cardHeader.badge')}</Badge>}
          />
        </Card>
      </Specimen>
      <Specimen caption={t('gallery.cards.actionBar.caption')}>
        <Card>
          <ActionBar
            align="end"
            size="md"
            actions={[
              { id: 'share', label: t('gallery.cards.actionBar.share'), onSelect: noop, variant: 'ghost' },
              { id: 'cancel', label: t('gallery.cards.actionBar.cancel'), onSelect: noop },
              { id: 'save', label: t('gallery.cards.actionBar.save'), onSelect: noop, variant: 'primary' },
            ]}
          />
        </Card>
      </Specimen>
      {/* @gen:specimens:cards */}
    </GallerySection>
  );
}
