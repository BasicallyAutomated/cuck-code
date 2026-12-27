/** A link that looks like a button: the landing page's calls to action and download buttons. */
import { html, type SafeHtml } from '../html.ts';
import { icon } from '../icons.ts';

export interface ButtonLinkProps {
  readonly href: string;
  readonly label: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet';
  /** A lucide icon name (loaded with loadIcons). */
  readonly icon?: string;
}

export function ButtonLink({ href, label, variant = 'primary', icon: name }: ButtonLinkProps): SafeHtml {
  return html`<a class="c-button c-button--${variant}" href="${href}"
    >${name === undefined ? '' : icon(name)}<span>${label}</span></a
  >`;
}
