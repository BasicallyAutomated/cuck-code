/**
 * The "Brand type" gallery section (made by pnpm new:component --section brand-type): the font roles with their
 * families, the type scale as live specimens (size and line height, each line box banded) with each step's "use
 * for" note, and the weights. Read from the active brand, so the tuning panel's type changes show here live.
 * Specimens go above the anchor.
 */
import type { TypeScaleStep } from '../../../../brand/types.ts';
import { TYPE_STEP_USAGE } from '../../../../scripts/lib/design-bible-usage.ts';
import { t } from '../../../copy/index.ts';
import { TokenScale, TypeSpecimen, type FontWeightName } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { fontSizeToken, fontToken, fontWeightToken } from '../brand-data.ts';
import { useBrandView } from '../brand-view.ts';

const FAMILIES = ['sans', 'display', 'mono'] as const;

export function BrandTypeSection() {
  const { brand } = useBrandView();
  const { fonts, scale, weight } = brand.typography;
  const specimen = t('gallery.brandType.specimen');
  return (
    <GallerySection name="brand-type" title={t('gallery.brandType.title')}>
      <Specimen caption={t('gallery.brandType.familiesCaption')}>
        <TokenScale
          label={t('gallery.brandType.familyList')}
          items={FAMILIES.map((family) => ({
            id: family,
            title: t(`gallery.brandType.families.${family}`),
            token: fontToken(family),
            value: fonts[family].family,
            children: (
              <TypeSpecimen family={family} size="xl" lines={false}>
                {specimen}
              </TypeSpecimen>
            ),
          }))}
        />
      </Specimen>
      <Specimen caption={t('gallery.brandType.scaleCaption')}>
        <TokenScale
          label={t('gallery.brandType.scaleList')}
          items={(Object.keys(scale) as TypeScaleStep[]).map((step) => ({
            id: step,
            title: t('gallery.brandType.step', { step }),
            token: fontSizeToken(step),
            value: `${scale[step].size} / ${scale[step].lineHeight}`,
            note: t('gallery.brand.note', { note: TYPE_STEP_USAGE[step].replaceAll('`', '') }),
            children: (
              <TypeSpecimen family={step === '3xl' || step === '2xl' ? 'display' : 'sans'} size={step}>
                {specimen}
              </TypeSpecimen>
            ),
          }))}
        />
      </Specimen>
      <Specimen caption={t('gallery.brandType.weightsCaption')}>
        <TokenScale
          label={t('gallery.brandType.weightList')}
          layout="grid"
          items={(Object.keys(weight) as FontWeightName[]).map((name) => ({
            id: name,
            title: t('gallery.brandType.weight', { name }),
            token: fontWeightToken(name),
            value: String(weight[name]),
            children: (
              <TypeSpecimen family="sans" size="lg" weight={name} lines={false}>
                {specimen}
              </TypeSpecimen>
            ),
          }))}
        />
      </Specimen>
      {/* @gen:specimens:brand-type */}
    </GallerySection>
  );
}
