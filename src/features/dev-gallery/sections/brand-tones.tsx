/**
 * A Brand colours gallery section: colour roles of the active brand in light and dark side by side
 * (brand-shared.tsx, the COLOR_GROUPS registry in ../brand-data.ts). Specimens go above the anchor.
 */
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { COLOR_SECTIONS } from '../brand-data.ts';
import { useBrandView } from '../brand-view.ts';
import { ColorGroups } from './brand-shared.tsx';

export function BrandTonesSection() {
  const view = useBrandView();
  return (
    <GallerySection name="brand-tones" title={t('gallery.brandTones.title')}>
      <Specimen caption={t('gallery.brandTones.caption')}>
        <ColorGroups groups={COLOR_SECTIONS['brand-tones']} view={view} />
      </Specimen>
      {/* @gen:specimens:brand-tones */}
    </GallerySection>
  );
}
