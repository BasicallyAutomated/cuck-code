/** The first focusable element of every page: jumps past the header to the page's main content. */
import { html, type SafeHtml } from '../html.ts';

export const MAIN_ID = 'content';

export function SkipLink({ label }: { readonly label: string }): SafeHtml {
  return html`<a class="c-skip-link" href="#${MAIN_ID}">${label}</a>`;
}
