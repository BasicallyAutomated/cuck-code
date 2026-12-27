/**
 * The HTML document every page shares: head (title, description, canonical, OpenGraph and Twitter cards, both
 * theme colours, the icon, the pre-paint theme script, the site module), then skip link, header, main, footer.
 * No inline script or style anywhere (the CSP allows only same-origin files).
 */
import { attr, html, trusted, type SafeHtml } from '../html.ts';
import { MAIN_ID, SkipLink } from './SkipLink.ts';

/**
 * The pre-paint theme script is a classic script, which Vite's HTML build would try (and fail) to bundle. Pages
 * carry this marker instead; the site plugin turns it into the `<script src>` after Vite processed the page.
 */
export const THEME_BOOT_MARKER = /<!--site:theme-boot (\/[\w./-]+)-->/;

export function themeBootMarker(url: string): SafeHtml {
  if (!/^\/[\w./-]+$/.test(url)) throw new Error(`[site] unexpected theme-boot URL ${url}`);
  return trusted(`<!--site:theme-boot ${url}-->`);
}

export interface PageHead {
  readonly lang: string;
  readonly dir: 'ltr' | 'rtl';
  readonly title: string;
  readonly description: string;
  /** Absolute URL of this page. */
  readonly canonical: string;
  readonly siteName: string;
  /** Absolute URL of the OpenGraph image, and its type. */
  readonly ogImage: { readonly url: string; readonly type: string; readonly width: number; readonly height: number };
  readonly themeColor: { readonly light: string; readonly dark: string };
  readonly iconUrl: string;
  readonly themeBootUrl: string;
  /** The site module (theme toggle, search). */
  readonly moduleUrl: string;
  readonly robots?: string;
}

export interface PageProps {
  readonly head: PageHead;
  readonly skipLabel: string;
  readonly header: SafeHtml;
  readonly footer: SafeHtml;
  readonly children: SafeHtml;
}

export function Page({ head, skipLabel, header, footer, children }: PageProps): SafeHtml {
  return html`<!doctype html>
    <html lang="${head.lang}" dir="${head.dir}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${head.title}</title>
        <meta name="description" content="${head.description}" />
        <link rel="canonical" href="${head.canonical}" />
        ${head.robots === undefined ? '' : html`<meta name="robots" content="${head.robots}" />`}
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="${head.themeColor.light}" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="${head.themeColor.dark}" />
        <meta name="color-scheme" content="light dark" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="${head.siteName}" />
        <meta property="og:title" content="${head.title}" />
        <meta property="og:description" content="${head.description}" />
        <meta property="og:url" content="${head.canonical}" />
        <meta property="og:image" content="${head.ogImage.url}" />
        <meta property="og:image:type" content="${head.ogImage.type}" />
        <meta property="og:image:width" ${attr('content', head.ogImage.width)} />
        <meta property="og:image:height" ${attr('content', head.ogImage.height)} />
        <meta name="twitter:card" content="summary_large_image" />
        <link rel="icon" type="image/svg+xml" href="${head.iconUrl}" />
        ${themeBootMarker(head.themeBootUrl)}
        <script type="module" src="${head.moduleUrl}"></script>
      </head>
      <body>
        ${SkipLink({ label: skipLabel })} ${header}
        <main class="c-main" id="${MAIN_ID}" tabindex="-1">${children}</main>
        ${footer}
      </body>
    </html>`;
}
