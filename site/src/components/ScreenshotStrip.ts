/**
 * Screenshots in a row (a scrolling strip on phones): each a light and a dark image, the one matching the theme
 * shown; a missing image becomes a captioned placeholder drawn from tokens. Images load lazily.
 */
import { html, type SafeHtml } from '../html.ts';

export interface ScreenshotItem {
  readonly caption: string;
  /** Alt text of the image (what it shows). */
  readonly alt: string;
  readonly light: { readonly src: string; readonly width: number; readonly height: number } | null;
  readonly dark: { readonly src: string; readonly width: number; readonly height: number } | null;
  /** Shown instead of a missing image. */
  readonly placeholder: string;
}

function image(source: NonNullable<ScreenshotItem['light']>, alt: string, scheme: 'light' | 'dark' | 'both'): SafeHtml {
  const scope = scheme === 'both' ? '' : ` c-scheme-${scheme}`;
  return html`<img
    class="c-shot__img${scope}"
    src="${source.src}"
    alt="${alt}"
    width="${source.width}"
    height="${source.height}"
    loading="lazy"
    decoding="async"
  />`;
}

export function ScreenshotStrip({
  items,
  label,
}: {
  readonly items: readonly ScreenshotItem[];
  readonly label: string;
}): SafeHtml {
  return html`<ul class="c-shots" aria-label="${label}" tabindex="0">
    ${items.map((item) => {
      const pictures =
        item.light === null
          ? html`<span class="c-shot__placeholder">${item.placeholder}</span>`
          : item.dark === null
            ? image(item.light, item.alt, 'both')
            : html`${image(item.light, item.alt, 'light')}${image(item.dark, item.alt, 'dark')}`;
      return html`<li class="c-shot">
        <figure class="c-shot__figure">
          <div class="c-shot__frame">${pictures}</div>
          <figcaption class="c-shot__caption">${item.caption}</figcaption>
        </figure>
      </li>`;
    })}
  </ul>`;
}
