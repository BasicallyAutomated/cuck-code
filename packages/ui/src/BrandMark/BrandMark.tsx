/**
 * BrandMark — the in-app logo the host's brand installs (`installKitBrand`, adapters/brand.ts; the app
 * installs the brand plugin's `virtual:brand-assets`). The only reader of brand art. Named "{appName}" unless `decorative`.
 *
 * The logo sits on the app's own surfaces, so it comes in a light and a dark variant; both are rendered and
 * the stylesheet shows the one for the resolved theme (an explicit `data-theme`, else the OS preference), with
 * no JS and no flash on a theme switch. The hidden one is `display: none`, so it is not in the accessibility tree.
 * `scheme` pins one variant (a light or dark sample beside the other, whatever the theme).
 *
 * `ink="accent"` (or `"ink"`) draws the logo's shape in the accent token (or the muted ink) instead: one element
 * whose fill is masked by the logo art (its alpha only, so it works for any brand's logo and follows the theme through the token). The mask
 * URL is set through CSSOM (the style prop), which the CSP permits; the art is the same file the image uses.
 */
import type { CSSProperties } from 'react';
import { kitBrand } from '../adapters/brand.ts';
import { t } from '../adapters/strings.ts';
import type { BrandMarkProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './BrandMark.module.css';

export function BrandMark({ size = 'md', decorative = false, ink = 'brand', scheme }: BrandMarkProps) {
  const { logoUrl, logoDarkUrl } = kitBrand();
  if (logoUrl === '') return null;
  const VARIANTS = [
    ['light', logoUrl],
    ['dark', logoDarkUrl],
  ] as const;
  /** The logo as a mask image (the light variant: both variants share one shape). */
  const MASK = { '--_logo': `url("${logoUrl}")` } as CSSProperties;
  if (ink !== 'brand') {
    return (
      <span
        className={cx(styles['mark'], styles['one-ink'], styles[ink], styles[size])}
        style={MASK}
        {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': t('ui.brandMark.label') })}
      />
    );
  }
  const alt = decorative ? '' : t('ui.brandMark.label');
  // A fixed scheme draws that variant alone; otherwise both, and the stylesheet shows the theme's.
  const variants = scheme === undefined ? VARIANTS : VARIANTS.filter(([variant]) => variant === scheme);
  return variants.map(([variant, src]) => (
    <img
      key={variant}
      src={src}
      alt={alt}
      className={cx(styles['mark'], styles[size], scheme === undefined && styles[variant])}
      draggable={false}
      decoding="async"
    />
  ));
}
