/**
 * Icon — renders a semantic icon sized and stroked by brand tokens (CSS, so a rebrand or the 200% text project
 * scales them). Decorative by default (`aria-hidden`); with `label` it becomes a named image.
 *
 * A name with a brand glyph (registry BRAND_GLYPHS) is drawn from its path data while the brand file says
 * `icon.glyphs: 'brand'`: stroke-only in `currentColor`, round caps and joins, the accent path in the red thread
 * (`--cc-color-motif`, stamped `data-thread` so a filled control can draw it in its own ink),
 * and the plainer `small` drawing at `sm`. Every other name (or every name, under 'base') is the base-set glyph.
 * Stamps `data-ui="icon"`: every `<svg>` outside message content must come from here (e2e data-ui check).
 */
import type { IconProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { GLYPH_SVG_ATTRIBUTES } from './glyphs/render.ts';
import { ACTIVE_BRAND_GLYPHS } from './family.ts';
import { DIRECTIONAL_ICONS, ICON_GLYPHS } from './registry.ts';
import styles from './Icon.module.css';

export function Icon({ name, size = 'md', label }: IconProps) {
  const a11y = label === undefined ? { 'aria-hidden': true as const } : { role: 'img' as const, 'aria-label': label };
  const className = cx(styles['icon'], styles[size], DIRECTIONAL_ICONS.has(name) && styles['directional']);
  const drawn = ACTIVE_BRAND_GLYPHS[name];
  if (drawn !== undefined) {
    const paths = size === 'sm' && drawn.small !== undefined ? drawn.small : drawn.paths;
    return (
      <svg
        {...a11y}
        {...GLYPH_SVG_ATTRIBUTES}
        focusable="false"
        data-ui="icon"
        data-icon={name}
        data-glyph="brand"
        className={className}
      >
        {paths.map((path) => (
          <path
            key={path.d}
            d={path.d}
            {...(path.accent === true ? { className: styles['accent'], 'data-thread': '' } : {})}
          />
        ))}
      </svg>
    );
  }
  const Glyph = ICON_GLYPHS[name];
  return <Glyph {...a11y} focusable="false" data-ui="icon" data-icon={name} data-glyph="base" className={className} />;
}
