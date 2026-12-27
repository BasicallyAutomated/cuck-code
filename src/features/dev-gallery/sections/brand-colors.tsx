/**
 * The "Brand colors: surfaces and ink" gallery section (made by pnpm new:component --section brand-colors): which
 * brand file is showing (live with `pnpm brand:use` and the tuning panel), then the surface and ink roles in light
 * and dark side by side, each with its token, values, "use for" note and contrast pairs. Every value is read from
 * the active brand (brand-shared.tsx); the other colour groups are in brand-accents, brand-ui-colors and
 * brand-overlays. Specimens go above the anchor.
 */
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { COLOR_SECTIONS } from '../brand-data.ts';
import { useBrandView } from '../brand-view.ts';
import { ActiveBrandCallout, ColorGroups } from './brand-shared.tsx';

export function BrandColorsSection() {
  const view = useBrandView();
  return (
    <GallerySection name="brand-colors" title={t('gallery.brandColors.title')}>
      <Specimen caption={t('gallery.brandColors.activeCaption')}>
        <ActiveBrandCallout view={view} />
      </Specimen>
      <Specimen caption={t('gallery.brandColors.caption')}>
        <ColorGroups groups={COLOR_SECTIONS['brand-colors']} view={view} />
      </Specimen>
      {/* @gen:specimens:brand-colors */}
    </GallerySection>
  );
}
