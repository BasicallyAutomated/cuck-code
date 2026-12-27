/** How the builder names a block: what tells it apart from others of its kind. */
import type { AppBlock } from '../contract/app-contract.generated.ts';

const SNIPPET = 40;

const snippet = (text: string): string => (text.length > SNIPPET ? `${text.slice(0, SNIPPET).trimEnd()}…` : text);

/** What tells a block apart from others of its kind (its text, title, label, collection). */
export function blockDetail(block: AppBlock): string {
  switch (block.type) {
    case 'heading':
    case 'text':
      return snippet(block.text);
    case 'image':
    case 'model':
      return snippet(block.alt);
    case 'form':
    case 'table':
    case 'list':
      return block.title ?? block.collection;
    case 'chart':
      return block.title;
    case 'stat':
    case 'button':
      return block.label;
    case 'input':
      return block.variable;
    case 'card':
      return block.title ?? '';
    case 'grid':
    case 'tabs':
      return '';
  }
}
