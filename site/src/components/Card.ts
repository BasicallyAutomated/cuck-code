/** A raised surface with an optional icon tile, a title and body text: feature cards, plan cards. */
import { html, type SafeHtml } from '../html.ts';
import { icon } from '../icons.ts';

export interface CardProps {
  readonly title: string;
  /** Heading level inside its section. */
  readonly level?: 3 | 4;
  readonly icon?: string;
  readonly body?: string;
  /** Extra content under the body (a price, a list, an action). */
  readonly children?: SafeHtml;
  readonly highlighted?: boolean;
  /** A short label above the title ("Recommended"). */
  readonly badge?: string;
  /** Makes the title a link (the whole card is the link's target area). */
  readonly href?: string;
}

export function IconTile({ name }: { readonly name: string }): SafeHtml {
  return html`<span class="c-icon-tile">${icon(name)}</span>`;
}

export function Card({
  title,
  level = 3,
  icon: name,
  body,
  children,
  highlighted = false,
  badge,
  href,
}: CardProps): SafeHtml {
  const text = href === undefined ? html`${title}` : html`<a class="c-card__link" href="${href}">${title}</a>`;
  const heading =
    level === 3 ? html`<h3 class="c-card__title">${text}</h3>` : html`<h4 class="c-card__title">${text}</h4>`;
  return html`<article class="c-card${highlighted ? ' c-card--highlighted' : ''}">
    ${badge === undefined ? '' : html`<p class="c-card__badge">${badge}</p>`}
    ${name === undefined ? '' : IconTile({ name })} ${heading}
    ${body === undefined ? '' : html`<p class="c-card__body">${body}</p>`} ${children ?? ''}
  </article>`;
}

/** Cards in a responsive grid (one column on phones). */
export function CardGrid({ cards }: { readonly cards: readonly SafeHtml[] }): SafeHtml {
  return html`<div class="c-card-grid">${cards}</div>`;
}
