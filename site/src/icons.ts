/**
 * Icons: the app's base set (lucide, ISC), drawn as inline SVG at build time from each icon's node data, so the
 * page carries no icon script. Decorative only (`aria-hidden`); the text next to an icon names the thing.
 * The stroke width is the brand's (`--icon-stroke`).
 */
import { html, trusted, type SafeHtml } from './html.ts';
import { escapeAttribute } from '../../src/workers/markdown/html.ts';

type IconNode = readonly (readonly [string, Readonly<Record<string, string | number>>])[];

const cache = new Map<string, IconNode>();
const SAFE_NAME = /^[a-z0-9-]+$/;
const SAFE_ATTRIBUTE = /^[a-z][a-z-]*$/;

/** Loads icons by lucide file name (`messages-square`) before rendering. */
export async function loadIcons(names: Iterable<string>): Promise<void> {
  for (const name of new Set(names)) {
    if (cache.has(name)) continue;
    if (!SAFE_NAME.test(name)) throw new Error(`[site] icon name "${name}" is not a lucide file name`);
    const module = (await import(/* @vite-ignore */ `lucide-react/dist/esm/icons/${name}.mjs`)) as {
      readonly __iconData?: { readonly node: IconNode };
    };
    if (module.__iconData === undefined) throw new Error(`[site] lucide-react has no icon data for "${name}"`);
    cache.set(name, module.__iconData.node);
  }
}

/** An icon loaded with loadIcons. */
export function icon(name: string): SafeHtml {
  const node = cache.get(name);
  if (node === undefined) throw new Error(`[site] icon "${name}" was not loaded (loadIcons)`);
  const children = node
    .map(([tag, attrs]) => {
      if (!SAFE_ATTRIBUTE.test(tag)) return '';
      const rendered = Object.entries(attrs)
        .filter(([key]) => key !== 'key' && SAFE_ATTRIBUTE.test(key))
        .map(([key, value]) => ` ${key}="${escapeAttribute(String(value))}"`)
        .join('');
      return `<${tag}${rendered}/>`;
    })
    .join('');
  return html`<svg
    class="c-icon"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    ${trusted(children)}
  </svg>`;
}
