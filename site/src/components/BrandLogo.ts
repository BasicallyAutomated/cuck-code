/**
 * The brand's logo in both schemes: the light and dark logo SVGs the brand file generates (or overrides), the one
 * matching the theme shown (`.c-scheme-*`, base.css). Pass `alt: ''` where visible text names it already.
 */
import { html, type SafeHtml } from '../html.ts';

export interface BrandLogoProps {
  readonly light: string;
  readonly dark: string;
  readonly alt: string;
  readonly size?: 'sm' | 'lg';
}

export function BrandLogo({ light, dark, alt, size = 'sm' }: BrandLogoProps): SafeHtml {
  return html`<span class="c-logo c-logo--${size}"
    ><img class="c-logo__img c-scheme-light" src="${light}" alt="${alt}" width="64" height="64" /><img
      class="c-logo__img c-scheme-dark"
      src="${dark}"
      alt="${alt}"
      width="64"
      height="64"
  /></span>`;
}
