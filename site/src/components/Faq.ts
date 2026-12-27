/** Questions as native disclosures (`details`/`summary`: keyboard and screen readers for free, no script). */
import { html, type SafeHtml } from '../html.ts';

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export function Faq({ items }: { readonly items: readonly FaqItem[] }): SafeHtml {
  return html`<div class="c-faq">
    ${items.map(
      (item) =>
        html`<details class="c-faq__item">
          <summary class="c-faq__question">${item.question}</summary>
          <p class="c-faq__answer">${item.answer}</p>
        </details>`,
    )}
  </div>`;
}
