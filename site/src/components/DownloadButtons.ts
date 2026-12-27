/** One button per platform the config links to (a null link hides its button). */
import { html, type SafeHtml } from '../html.ts';
import { ButtonLink } from './Button.ts';

export interface DownloadItem {
  readonly href: string;
  readonly label: string;
  readonly icon: string;
  readonly primary?: boolean;
}

export function DownloadButtons({ items }: { readonly items: readonly DownloadItem[] }): SafeHtml {
  return html`<div class="c-downloads">
    ${items.map((item) =>
      ButtonLink({
        href: item.href,
        label: item.label,
        icon: item.icon,
        variant: item.primary === true ? 'primary' : 'secondary',
      }),
    )}
  </div>`;
}
