/** The site footer: link groups (product, legal) and the brand's copyright line. */
import { html, type SafeHtml } from '../html.ts';
import type { NavLink } from './Header.ts';

export interface FooterGroup {
  readonly title: string;
  readonly links: readonly NavLink[];
}

export interface FooterProps {
  readonly label: string;
  readonly groups: readonly FooterGroup[];
  readonly copyright: string;
}

export function Footer({ label, groups, copyright }: FooterProps): SafeHtml {
  return html`<footer class="c-footer">
    <nav class="c-footer__inner" aria-label="${label}">
      ${groups
        .filter((group) => group.links.length > 0)
        .map(
          (group) =>
            html`<div class="c-footer__group">
              <h2 class="c-footer__title">${group.title}</h2>
              <ul class="c-footer__list">
                ${group.links.map((link) => html`<li><a class="c-footer__link" href="${link.href}">${link.label}</a></li>`)}
              </ul>
            </div>`,
        )}
    </nav>
    <p class="c-footer__copyright">${copyright}</p>
  </footer>`;
}
