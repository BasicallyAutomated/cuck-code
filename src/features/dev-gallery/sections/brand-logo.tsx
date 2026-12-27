/**
 * The "Brand logo" gallery section (made by pnpm new:component --section brand-logo): the BrandMark art in each
 * scheme and the one-ink signatures (accent, muted ink), shown in light and dark whatever the theme (SchemeScope);
 * the clear space (ClearSpaceGuide); the sizes, sm being the minimum; and a link to the icons and brand glyphs.
 * The art is the active brand's (virtual:brand-assets). Specimens go above the anchor.
 */
import type { ReactNode } from 'react';
import { GALLERY_SECTION_PARAM, paths } from '../../../app/route-paths.ts';
import { t, type CopyText } from '../../../copy/index.ts';
import { BrandMark, ClearSpaceGuide, Grid, Inline, Link, SchemeScope, Stack, Text } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { SCHEMES } from '../brand-data.ts';
import { schemeLabel } from '../brand-view.ts';

const SIZES = ['sm', 'md', 'lg'] as const;

/** A mark with its caption under it (layout only). */
function Captioned({ caption, children }: { readonly caption: CopyText; readonly children: ReactNode }) {
  return (
    <Stack gap="1" align="center">
      {children}
      <Text size="xs" tone="muted" align="center">
        {caption}
      </Text>
    </Stack>
  );
}

export function BrandLogoSection() {
  return (
    <GallerySection name="brand-logo" title={t('gallery.brandLogo.title')}>
      <Specimen caption={t('gallery.brandLogo.variantsCaption')}>
        <Grid minColumn="md" gap="2">
          {SCHEMES.map((scheme) => {
            const name = schemeLabel(scheme);
            return (
              <SchemeScope key={scheme} scheme={scheme} label={name} padding="4">
                <Inline gap="5" wrap align="end">
                  <Captioned caption={t('gallery.brandLogo.art', { scheme: name })}>
                    <BrandMark size="lg" scheme={scheme} decorative />
                  </Captioned>
                  <Captioned caption={t('gallery.brandLogo.accent', { scheme: name })}>
                    <BrandMark size="lg" ink="accent" decorative />
                  </Captioned>
                  <Captioned caption={t('gallery.brandLogo.ink', { scheme: name })}>
                    <BrandMark size="lg" ink="ink" decorative />
                  </Captioned>
                </Inline>
              </SchemeScope>
            );
          })}
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.brandLogo.clearSpaceCaption')}>
        <Inline gap="6" wrap align="center">
          <ClearSpaceGuide size="md" label={t('gallery.brandLogo.clearSpace', { size: 'md' })} />
          <ClearSpaceGuide size="lg" label={t('gallery.brandLogo.clearSpace', { size: 'lg' })} />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.brandLogo.sizesCaption')}>
        <Inline gap="6" wrap align="end">
          {SIZES.map((size) => (
            <Captioned key={size} caption={t('gallery.brandLogo.size', { size })}>
              <BrandMark size={size} decorative />
            </Captioned>
          ))}
        </Inline>
        <Link to={`${paths.route('gallery')}?${GALLERY_SECTION_PARAM}=icons`}>{t('gallery.brandLogo.iconsLink')}</Link>
      </Specimen>
      {/* @gen:specimens:brand-logo */}
    </GallerySection>
  );
}
