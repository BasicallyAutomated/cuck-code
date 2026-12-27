/** The landing page's opening: the brand mark, the one h1, a lede and up to two calls to action. */
import { html, type SafeHtml } from '../html.ts';
import { BrandLogo, type BrandLogoProps } from './BrandLogo.ts';
import { ButtonLink, type ButtonLinkProps } from './Button.ts';

export interface HeroProps {
  readonly title: string;
  readonly lede: string;
  readonly logo: Omit<BrandLogoProps, 'alt' | 'size'>;
  readonly actions: readonly ButtonLinkProps[];
}

export function Hero({ title, lede, logo, actions }: HeroProps): SafeHtml {
  return html`<section class="c-hero" aria-labelledby="hero-title">
    <div class="c-hero__inner">
      ${BrandLogo({ ...logo, alt: '', size: 'lg' })}
      <h1 class="c-hero__title" id="hero-title">${title}</h1>
      <p class="c-hero__lede">${lede}</p>
      <div class="c-hero__actions">${actions.map((action) => ButtonLink(action))}</div>
    </div>
  </section>`;
}
