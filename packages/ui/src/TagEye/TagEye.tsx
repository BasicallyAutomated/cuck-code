/**
 * TagEye — the logo, drawn live (./art.tsx): at rest the mark (`<•>`, the brand logo's shapes in the theme's inks), and
 * while `watching` the eye it morphs into, its pupil looking around; it morphs back when the work stops. Always
 * decorative: the text beside it says what is happening. Props and when to use it: ../types.ts.
 *
 * Like BrandMark, nothing when the host installs no logo (`installKitBrand`). The art is this brand's own drawing (a
 * rebrand redraws it, as it does the spot illustrations).
 */
import { kitBrand } from '../adapters/brand.ts';
import type { TagEyeProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { TagEyeArt } from './art.tsx';
import styles from './TagEye.module.css';

export function TagEye({ size = 'md', watching = false, ink = 'brand', still = false, opens = true }: TagEyeProps) {
  if (kitBrand().logoUrl === '') return null;
  return (
    <TagEyeArt
      className={cx(styles['tag-eye'], styles[size])}
      data-ui="tag-eye"
      watching={watching}
      ink={ink}
      motion={still ? 'still' : 'loop'}
      opens={opens}
    />
  );
}
