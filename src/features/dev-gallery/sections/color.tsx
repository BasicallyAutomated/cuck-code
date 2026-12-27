/**
 * The "Color" gallery section, made by pnpm new:component --section color: the ColorField in its states. The
 * sample values are the brand's own accent and danger inks (read through '#brand', never typed here).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { brand } from '#brand';
import { useState } from 'react';
import { t } from '../../../copy/index.ts';
import { ColorField, Grid } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';

function ColorFieldSpecimens() {
  const [accent, setAccent] = useState<string>(brand.color.accent.light);
  const [danger, setDanger] = useState<string>(brand.color.danger.light);
  return (
    <Grid minColumn="md" gap="4" align="start">
      <ColorField label={t('gallery.color.colorField.label')} value={accent} onChange={setAccent} />
      <ColorField
        label={t('gallery.color.colorField.describedLabel')}
        description={t('gallery.color.colorField.description')}
        value={danger}
        onChange={setDanger}
      />
      <ColorField
        label={t('gallery.color.colorField.errorLabel')}
        error={t('gallery.color.colorField.error')}
        value={danger}
        onChange={setDanger}
      />
      <ColorField label={t('gallery.color.colorField.disabledLabel')} disabled value={accent} onChange={setAccent} />
    </Grid>
  );
}

export function ColorSection() {
  return (
    <GallerySection name="color" title={t('gallery.color.title')}>
      <Specimen caption={t('gallery.color.colorField.caption')}>
        <ColorFieldSpecimens />
      </Specimen>
      {/* @gen:specimens:color */}
    </GallerySection>
  );
}
