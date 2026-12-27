/**
 * Brand art. Defaults are GENERATED from the brand colors (a text-free chat-bubble mark: no fonts, so any
 * rasterizer — `tauri icon`/resvg, browsers — renders it identically without system fonts). Teams can
 * override with `assets.iconSvg` / `assets.logoSvg` / `assets.logoDarkSvg` (paths relative to the brand's
 * assets/ directory).
 *
 * The app icon is one image for both schemes (the OS shows it on its own surfaces). The in-app logo
 * (BrandMark) sits on the app's surfaces, so it comes in a light and a dark variant: the generated one uses
 * that scheme's accent pair, and BrandMark shows the variant for the resolved theme.
 *
 * PNG favicons, the apple-touch-icon and the manifest PNGs are rasterized by scripts/brand-sync.ts into
 * `<publicDir>/brand/` (PUBLIC_ICONS below is the shared naming contract); the HTML transform and the
 * manifest only reference the ones that exist and were rasterized from the active icon (index.ts).
 */
import type { BrandConfig, SchemeColor } from '../../brand/types.ts';
import { mustParseColor, toHex } from './color.ts';

/** Reads a file relative to the brand's assets/ directory. */
export type ReadAsset = (relativePath: string) => string;

/** Grid of the generated art (512 = the largest raster size). */
const SIZE = 512;
/**
 * Bubble with a tail and three "typing" dots. Kept inside the maskable safe zone (a centered circle of
 * radius 0.4 × size) so the same art works for `purpose: maskable` and OS icon masks.
 */
const BUBBLE_PATH =
  'M168 128H344A56 56 0 0 1 400 184V280A56 56 0 0 1 344 336H240L164 400L172 336H168A56 56 0 0 1 112 280V184A56 56 0 0 1 168 128Z';
const DOTS = [192, 256, 320].map((cx) => ({ cx, cy: 232, r: 24 }));

function dots(fill: string): string {
  return DOTS.map((d) => `<circle cx="${String(d.cx)}" cy="${String(d.cy)}" r="${String(d.r)}" fill="${fill}"/>`).join(
    '',
  );
}

/** The color scheme a logo variant is drawn for. */
export type LogoScheme = keyof SchemeColor;

function brandInk(brand: BrandConfig, scheme: LogoScheme): { accent: string; onAccent: string } {
  return {
    accent: toHex(mustParseColor(brand.color.accent[scheme])),
    onAccent: toHex(mustParseColor(brand.color.accentFg[scheme])),
  };
}

/** App icon: accent tile, accent-fg bubble, accent "typing" dots (the light-scheme pair: the brand's primary). */
export function generatedIconSvg(brand: BrandConfig): string {
  const { accent, onAccent } = brandInk(brand, 'light');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(SIZE)}" height="${String(SIZE)}" viewBox="0 0 ${String(SIZE)} ${String(SIZE)}">` +
    `<rect width="${String(SIZE)}" height="${String(SIZE)}" rx="112" fill="${accent}"/>` +
    `<path d="${BUBBLE_PATH}" fill="${onAccent}"/>` +
    dots(accent) +
    `</svg>\n`
  );
}

/**
 * In-app logo mark (BrandMark): the bubble alone in that scheme's accent with accent-fg dots, cropped to its
 * bounds. The schema checks each scheme's accent on that scheme's surfaces and accent-fg on accent (both 4.5:1),
 * so either variant reads on the surfaces it is shown on.
 */
export function generatedLogoSvg(brand: BrandConfig, scheme: LogoScheme): string {
  const { accent, onAccent } = brandInk(brand, scheme);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="288" height="272" viewBox="112 128 288 272">` +
    `<path d="${BUBBLE_PATH}" fill="${accent}"/>` +
    dots(onAccent) +
    `</svg>\n`
  );
}

// ── Override safety ──────────────────────────────────────────────────────────────────────────────

const SVG_NS = 'http://www.w3.org/2000/svg';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';

/**
 * Static SVG 1.1/2 elements (lowercased: XML is case-sensitive, but a lenient HTML parse is not). Absent on
 * purpose: script, foreignObject (embeds HTML), handler/listener (SVG Tiny events) and anything not SVG.
 */
const SVG_ELEMENTS = new Set(
  [
    'a',
    'animate',
    'animateMotion',
    'animateTransform',
    'circle',
    'clipPath',
    'defs',
    'desc',
    'ellipse',
    'feBlend',
    'feColorMatrix',
    'feComponentTransfer',
    'feComposite',
    'feConvolveMatrix',
    'feDiffuseLighting',
    'feDisplacementMap',
    'feDistantLight',
    'feDropShadow',
    'feFlood',
    'feFuncA',
    'feFuncB',
    'feFuncG',
    'feFuncR',
    'feGaussianBlur',
    'feImage',
    'feMerge',
    'feMergeNode',
    'feMorphology',
    'feOffset',
    'fePointLight',
    'feSpecularLighting',
    'feSpotLight',
    'feTile',
    'feTurbulence',
    'filter',
    'g',
    'image',
    'line',
    'linearGradient',
    'marker',
    'mask',
    'metadata',
    'mpath',
    'path',
    'pattern',
    'polygon',
    'polyline',
    'radialGradient',
    'rect',
    'set',
    'stop',
    'style',
    'svg',
    'switch',
    'symbol',
    'text',
    'textPath',
    'title',
    'tspan',
    'use',
    'view',
  ].map((name) => name.toLowerCase()),
);
/** Names that execute or embed documents in any namespace a browser knows (SVG, XHTML, SVG Tiny). */
const ACTIVE_ELEMENTS = new Set([
  'script',
  'foreignobject',
  'handler',
  'listener',
  'iframe',
  'frame',
  'frameset',
  'embed',
  'object',
  'applet',
  'portal',
]);
/** HTML named references that can spell out a URL scheme (`&colon;`, `&Tab;` hide `javascript:` from a plain search). */
const NAMED_REFERENCES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n',
  sol: '/',
  lpar: '(',
  rpar: ')',
  period: '.',
  comma: ',',
  semi: ';',
  num: '#',
  excl: '!',
  nbsp: '\u00a0',
};
/**
 * Browsers drop ASCII tab/newline and leading C0 controls/spaces when parsing a URL scheme (`java\tscript:`
 * still runs), so they are stripped before searching for one.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const URL_IGNORED_RE = /[\u0000-\u0020]+/g;
/** Inline rasters are fine; any other data: URL (SVG, HTML) can carry script. */
const DATA_URL_RE = /data:(?!image\/(?:png|jpe?g|gif|webp|avif)[;,])/;

function decodeReferences(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi, (whole, hex?: string, dec?: string, name?: string) => {
    const code = hex !== undefined ? parseInt(hex, 16) : dec !== undefined ? Number(dec) : undefined;
    if (code !== undefined) return code <= 0x10ffff ? String.fromCodePoint(code) : '';
    return NAMED_REFERENCES[(name ?? '').toLowerCase()] ?? whole;
  });
}

/** Why `svg` could run script or embed a document when opened directly, or null when it is static art. */
export function unsafeSvgReason(svg: string): string | null {
  if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(svg)) return 'declares DTD entities (they can expand into markup)';
  const markup = svg.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g, '');

  // Namespace prefixes are free-form (`<s:script xmlns:s="…svg">` is a script element), so resolve them from
  // the declarations: the SVG namespace gets the allowlist, XHTML is refused, anything else (rdf:, inkscape:
  // editor metadata) is inert but still may not use an active element name. URIs are compared decoded
  // (`…/x&#104;tml` is the XHTML namespace to an XML parser), and a prefix may not be rebound, so one global map
  // is exact.
  const prefixes = new Map<string, string>();
  for (const match of markup.matchAll(/\sxmlns:([\w.-]+)\s*=\s*(["'])(.*?)\2/g)) {
    const prefix = match[1] ?? '';
    const uri = decodeReferences(match[3] ?? '');
    if (prefixes.has(prefix) && prefixes.get(prefix) !== uri) return `rebinds the namespace prefix "${prefix}"`;
    prefixes.set(prefix, uri);
  }
  for (const match of markup.matchAll(/\sxmlns\s*=\s*(["'])(.*?)\1/g)) {
    const uri = decodeReferences(match[2] ?? '');
    if (uri !== SVG_NS) return `declares the default namespace "${uri}" (only SVG is allowed)`;
  }
  for (const match of markup.matchAll(/<\/?([A-Za-z_][\w.-]*)(?::([\w.-]+))?/g)) {
    const [tag = '', first = '', second] = match;
    const prefix = second === undefined ? undefined : first;
    const local = (second ?? first).toLowerCase();
    if (ACTIVE_ELEMENTS.has(local)) return `contains <${tag.replace(/^<\/?/, '')}>`;
    const uri = prefix === undefined ? SVG_NS : prefixes.get(prefix);
    if (uri === XHTML_NS) return `contains HTML (<${prefix ?? ''}:${local}>)`;
    if (uri === SVG_NS && !SVG_ELEMENTS.has(local)) return `contains the non-SVG element <${local}>`;
  }
  // Event-handler attributes (`onload`, `onbegin`), prefixed or not; the name must start right after a delimiter.
  if (/[\s"'/](?:[\w.-]+:)?on[a-z]+\s*=/i.test(markup)) return 'contains an event-handler attribute';

  const flat = decodeReferences(svg).replace(URL_IGNORED_RE, '').toLowerCase();
  if (/(?:java|vb)script:/.test(flat)) return 'contains a javascript: URL';
  if (DATA_URL_RE.test(flat)) return 'contains a data: URL that is not a raster image';
  return null;
}

/**
 * SVGs are served same-origin, so an override must not be able to run script if opened directly.
 * Brand files are trusted repo content; this is defense in depth against a pasted-in export.
 */
export function assertSafeSvg(svg: string, label: string): string {
  if (!/<(?:[\w.-]+:)?svg[\s>]/i.test(svg)) throw new Error(`[brand] ${label} is not an SVG document`);
  const reason = unsafeSvgReason(svg);
  if (reason !== null) throw new Error(`[brand] ${label} ${reason}; export a static SVG (no script, HTML or events)`);
  return svg;
}

export function iconSvg(brand: BrandConfig, readFile: ReadAsset): string {
  const override = brand.assets.iconSvg;
  return override === undefined
    ? generatedIconSvg(brand)
    : assertSafeSvg(readFile(override), `assets.iconSvg (${override})`);
}

/**
 * The logo for one scheme. Dark falls back to the brand's own logo before the generated dark one, so a team that
 * supplies a single `logoSvg` sees its art in both schemes (never the generated bubble in dark mode).
 */
export function logoSvg(brand: BrandConfig, readFile: ReadAsset, scheme: LogoScheme): string {
  const { logoSvg: light, logoDarkSvg: dark } = brand.assets;
  if (scheme === 'dark' && dark !== undefined) return assertSafeSvg(readFile(dark), `assets.logoDarkSvg (${dark})`);
  return light === undefined
    ? generatedLogoSvg(brand, scheme)
    : assertSafeSvg(readFile(light), `assets.logoSvg (${light})`);
}

// ── Raster icons + web manifest ──────────────────────────────────────────────────────────────────

/** Directory under Vite's publicDir that brand-sync rasterizes PNGs into (served at `<base>brand/`). */
export const PUBLIC_BRAND_DIR = 'brand';

export interface PublicIcon {
  readonly file: string;
  readonly size: number;
  /** `<link rel>` to emit in index.html, or null when the PNG is for the manifest only. */
  readonly rel: 'icon' | 'apple-touch-icon' | null;
  readonly manifest: boolean;
}

/** Naming contract with scripts/brand-sync.ts (it writes these files; nothing here rasterizes). */
export const PUBLIC_ICONS: readonly PublicIcon[] = [
  { file: 'icon-32.png', size: 32, rel: 'icon', manifest: false },
  { file: 'apple-touch-icon.png', size: 180, rel: 'apple-touch-icon', manifest: false },
  { file: 'icon-192.png', size: 192, rel: null, manifest: true },
  { file: 'icon-512.png', size: 512, rel: null, manifest: true },
];

export interface ManifestIcon {
  readonly src: string;
  readonly sizes: string;
  readonly type: string;
  readonly purpose: string;
}

/**
 * The file types the share target accepts (capability `reach.shareTarget`): what the Files tab and a conversation can
 * take. The OS offers the app only for shares of these types.
 */
export const SHARE_ACCEPT = [
  'image/*',
  'video/*',
  'audio/*',
  'text/*',
  'application/pdf',
  '.md',
  '.csv',
  '.json',
] as const;

/**
 * The web manifest's `share_target` (capability `reach.shareTarget`): a multipart POST to the service worker's share
 * part (src/platform/service-worker/share-target.ts, SHARE_ACTION), which keeps it and opens the app's share page.
 */
export function shareTarget(base: string) {
  return {
    action: `${base === '.' ? './' : base}share-target`,
    method: 'POST',
    enctype: 'multipart/form-data',
    params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'files', accept: [...SHARE_ACCEPT] }] },
  };
}

/**
 * `manifest.webmanifest` contents. Icon URLs are absolute (base-prefixed) so the manifest's own URL does not matter.
 * `share`: the app is a share target (`share_target`).
 */
export function webManifest(
  brand: BrandConfig,
  icons: readonly ManifestIcon[],
  base: string,
  { share = false }: { readonly share?: boolean } = {},
): string {
  const background = toHex(mustParseColor(brand.color.bg.light));
  const manifest = {
    name: brand.app.name,
    short_name: brand.app.name,
    description: brand.app.description.short,
    lang: brand.app.locale,
    start_url: base,
    scope: base,
    display: 'standalone',
    theme_color: background,
    background_color: background,
    icons,
    ...(share ? { share_target: shareTarget(base) } : {}),
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
