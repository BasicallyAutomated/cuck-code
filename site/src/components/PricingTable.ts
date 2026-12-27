/** Plans side by side: name, price, description, highlights, an action; the recommended one stands out. */
import { html, type SafeHtml } from '../html.ts';
import { ButtonLink } from './Button.ts';
import { Card, CardGrid } from './Card.ts';

export interface PlanItem {
  readonly name: string;
  readonly description: string;
  /** The price line ("Free", "$20.00 a month"). */
  readonly price: string;
  /** A second price line ("or $192.00 a year"), when there is one. */
  readonly alternative: string | null;
  readonly highlights: readonly string[];
  readonly recommended: string | null;
  readonly action: { readonly href: string; readonly label: string };
}

export function PlanCard(plan: PlanItem): SafeHtml {
  return Card({
    title: plan.name,
    body: plan.description,
    highlighted: plan.recommended !== null,
    ...(plan.recommended === null ? {} : { badge: plan.recommended }),
    children: html`<p class="c-plan__price">${plan.price}</p>
      ${plan.alternative === null ? '' : html`<p class="c-plan__alternative">${plan.alternative}</p>`}
      <ul class="c-plan__highlights">
        ${plan.highlights.map((highlight) => html`<li>${highlight}</li>`)}
      </ul>
      <div class="c-plan__action">
        ${ButtonLink({ ...plan.action, variant: plan.recommended === null ? 'secondary' : 'primary' })}
      </div>`,
  });
}

export function PricingTable({ plans }: { readonly plans: readonly PlanItem[] }): SafeHtml {
  return CardGrid({ cards: plans.map(PlanCard) });
}
