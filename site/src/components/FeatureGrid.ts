/** The features the build advertises (site/src/advertised.ts), one card each. */
import type { SafeHtml } from '../html.ts';
import { Card, CardGrid } from './Card.ts';

export interface FeatureItem {
  readonly icon: string;
  readonly title: string;
  readonly body: string;
}

export function FeatureGrid({ items }: { readonly items: readonly FeatureItem[] }): SafeHtml {
  return CardGrid({ cards: items.map((item) => Card({ title: item.title, body: item.body, icon: item.icon })) });
}
