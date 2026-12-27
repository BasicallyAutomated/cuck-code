/** A landing-page section: an anchor id, a heading, an optional lede, then its content. */
import { html, type SafeHtml } from '../html.ts';

export interface SectionProps {
  readonly id: string;
  readonly title: string;
  readonly lede?: string;
  readonly tone?: 'plain' | 'sunken';
  readonly children: SafeHtml;
}

export function Section({ id, title, lede, tone = 'plain', children }: SectionProps): SafeHtml {
  return html`<section class="c-section c-section--${tone}" id="${id}" aria-labelledby="${id}-title">
    <div class="c-section__inner">
      <h2 class="c-section__title" id="${id}-title">${title}</h2>
      ${lede === undefined ? '' : html`<p class="c-section__lede">${lede}</p>`} ${children}
    </div>
  </section>`;
}
