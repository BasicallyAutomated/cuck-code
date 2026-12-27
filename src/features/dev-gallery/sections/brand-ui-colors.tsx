/**
 * A Brand colours gallery section: colour roles of the active brand in light and dark side by side
 * (brand-shared.tsx, the COLOR_GROUPS registry in ../brand-data.ts). Specimens go above the anchor.
 */
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { COLOR_SECTIONS } from '../brand-data.ts';
import { useBrandView } from '../brand-view.ts';
import { ColorGroups } from './brand-shared.tsx';

export function BrandUiColorsSection() {
  const view = useBrandView();
  return (
    <GallerySection name="brand-ui-colors" title={t('gallery.brandUiColors.title')}>
      <Specimen caption={t('gallery.brandUiColors.caption')}>
        <ColorGroups groups={COLOR_SECTIONS['brand-ui-colors']} view={view} />
      </Specimen>
      {/* @gen:specimens:brand-ui-colors */}
    </GallerySection>
  );
}
