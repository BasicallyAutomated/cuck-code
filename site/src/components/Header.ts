/** The site header: the brand (home link), the main navigation and the theme toggle. Wraps on narrow screens. */
import { html, type SafeHtml } from '../html.ts';
import { BrandLogo, type BrandLogoProps } from './BrandLogo.ts';
import { ThemeToggle, type ThemeToggleProps } from './ThemeToggle.ts';

export interface NavLink {
  readonly href: string;
  readonly label: string;
  /** The page (or section of it) this link points at is the one showing. */
  readonly current?: boolean;
}

export interface HeaderProps {
  readonly appName: string;
  readonly homeLabel: string;
  readonly logo: Omit<BrandLogoProps, 'alt' | 'size'>;
  readonly navLabel: string;
  readonly links: readonly NavLink[];
  readonly theme: ThemeToggleProps;
}

export function NavLinks({ label, links }: { readonly label: string; readonly links: readonly NavLink[] }): SafeHtml {
  return html`<nav class="c-nav" aria-label="${label}">
    <ul class="c-nav__list">
      ${links.map(
        (link) =>
          html`<li>
            <a class="c-nav__link" href="${link.href}" ${link.current === true ? html` aria-current="page"` : ''}
              >${link.label}</a
            >
          </li>`,
      )}
    </ul>
  </nav>`;
}

export function Header({ appName, homeLabel, logo, navLabel, links, theme }: HeaderProps): SafeHtml {
  return html`<header class="c-header">
    <div class="c-header__inner">
      <a class="c-header__brand" href="/" aria-label="${homeLabel}"
        >${BrandLogo({ ...logo, alt: '' })}<span class="c-header__name">${appName}</span></a
      >
      ${NavLinks({ label: navLabel, links })} ${ThemeToggle(theme)}
    </div>
  </header>`;
}
