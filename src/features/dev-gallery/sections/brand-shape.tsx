/**
 * The "Brand space and corners" gallery section (made by pnpm new:component --section brand-shape): the spacing
 * scale as bars and the corner roles as rounded boxes (with the step each plays), each with its token, value and
 * "use for" note, read from the active brand (elevation and motion: brand-motion.tsx). Specimens go above the anchor.
 */
import { RADIUS_ROLE_USAGE, SPACE_STEP_USAGE } from '../../../../scripts/lib/design-bible-usage.ts';
import { RADIUS_ROLES } from '../../../../tools/vite-plugin-brand/roles.ts';
import { t } from '../../../copy/index.ts';
import { TokenSample, TokenScale } from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import { radiusToken, spaceSteps, spaceToken } from '../brand-data.ts';
import { useBrandView } from '../brand-view.ts';

const note = (text: string) => t('gallery.brand.note', { note: text.replaceAll('`', '') });

export function BrandShapeSection() {
  const { brand } = useBrandView();
  return (
    <GallerySection name="brand-shape" title={t('gallery.brandShape.title')}>
      <Specimen caption={t('gallery.brandShape.spaceCaption')}>
        <TokenScale
          label={t('gallery.brandShape.spaceList')}
          items={spaceSteps(brand).map((step) => ({
            id: step,
            title: t('gallery.brandShape.space', { step }),
            token: spaceToken(step),
            value: brand.space[step as keyof typeof brand.space],
            note: note(SPACE_STEP_USAGE[step as keyof typeof SPACE_STEP_USAGE]),
            sample: <TokenSample kind="space" token={spaceToken(step)} />,
          }))}
        />
      </Specimen>
      <Specimen caption={t('gallery.brandShape.radiusCaption')}>
        <TokenScale
          label={t('gallery.brandShape.radiusList')}
          layout="grid"
          items={RADIUS_ROLES.map((role) => {
            const step = brand.radiusRoles[role];
            return {
              id: role,
              title: t('gallery.brandShape.radius', { role: t(`gallery.tune.shape.roles.${role}`), step }),
              token: radiusToken(role),
              value: brand.radius[step],
              note: note(RADIUS_ROLE_USAGE[role]),
              sample: <TokenSample kind="radius" token={radiusToken(role)} />,
            };
          })}
        />
      </Specimen>
      {/* @gen:specimens:brand-shape */}
    </GallerySection>
  );
}
