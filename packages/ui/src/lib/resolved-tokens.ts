/**
 * Resolved tokens — for engines that need concrete values instead of `var(--token)` (xterm.js paints colours itself
 * and parses only the CSS colour syntax it knows; it measures fonts in px). Values are read where the engine lives,
 * so a scheme scope (SchemeScope, `data-theme` on <html>) or a zoomed root font size is what they get.
 *
 *  - `readTokenColors`: each `--color-*` token as `#rrggbb` (`#rrggbbaa` when translucent). The browser resolves
 *    the token (a probe element's `color` takes `var(--token)`), and a 2D canvas converts whatever colour syntax it
 *    computed (oklch(), color-mix()…) to sRGB. Where no canvas exists (jsdom) the computed string is returned as is.
 *  - `readTokenLength`: a size token (`--cc-font-size-sm`, `--cc-line-height-sm`) in px, through the same probe.
 *  - `readTokenValue`: a token's raw computed value (a font stack).
 *  - `watchColorScheme`: calls back when the resolved scheme can have changed: `data-theme` on <html> (the app's
 *    theme switch) or the OS preference (`prefers-color-scheme`, `prefers-contrast`, forced colours).
 *
 * Probing writes CSSOM properties only (`element.style.color`), which the CSP (`style-src 'self'`) permits.
 */

/** The custom property's name, with its leading dashes (`--cc-color-code-bg`). */
export type TokenName = `--${string}`;

const HEX = (value: number): string => Math.round(value).toString(16).padStart(2, '0');

let canvasContext: CanvasRenderingContext2D | null | undefined;

function colorContext(doc: Document): CanvasRenderingContext2D | null {
  if (canvasContext !== undefined) return canvasContext;
  try {
    const canvas = doc.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    canvasContext = canvas.getContext('2d', { willReadFrequently: true });
  } catch {
    // jsdom: getContext is not implemented.
    canvasContext = null;
  }
  return canvasContext;
}

/** A computed CSS colour as `#rrggbb` / `#rrggbbaa`; the input unchanged when it cannot be converted. */
export function toHexColor(color: string, doc: Document = document): string {
  const rgb =
    /^rgba?\(\s*(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)(?:[,\s/]+(\d*(?:\.\d+)?%?))?\s*\)$/.exec(
      color.trim(),
    );
  if (rgb !== null) {
    const [, r = '0', g = '0', b = '0', a] = rgb;
    const alpha = a === undefined || a === '' ? 1 : a.endsWith('%') ? Number(a.slice(0, -1)) / 100 : Number(a);
    return `#${HEX(Number(r))}${HEX(Number(g))}${HEX(Number(b))}${alpha < 1 ? HEX(alpha * 255) : ''}`;
  }
  const context = colorContext(doc);
  if (context === null) return color;
  context.clearRect(0, 0, 1, 1);
  // A colour the canvas cannot parse leaves the previous fill: transparent, never a stale colour.
  context.fillStyle = 'transparent';
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(0, 0, 1, 1).data;
  return `#${HEX(r)}${HEX(g)}${HEX(b)}${a < 255 ? HEX(a) : ''}`;
}

/** Runs `read` with a hidden probe inside `element` (so it inherits the element's tokens), then removes it. */
function withProbe<T>(element: Element, read: (probe: HTMLElement, style: CSSStyleDeclaration) => T): T {
  const doc = element.ownerDocument;
  const probe = doc.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  element.appendChild(probe);
  try {
    return read(probe, getComputedStyle(probe));
  } finally {
    probe.remove();
  }
}

/** Each colour token, resolved where `element` sits, as hex. */
export function readTokenColors<K extends string>(
  element: Element,
  tokens: Readonly<Record<K, TokenName>>,
): Record<K, string> {
  return withProbe(element, (probe, style) => {
    const out = {} as Record<K, string>;
    for (const key of Object.keys(tokens) as K[]) {
      probe.style.color = `var(${tokens[key]})`;
      out[key] = toHexColor(style.color, element.ownerDocument);
    }
    return out;
  });
}

/** A size token in px where `element` sits (`--cc-font-size-sm` → 14); NaN when it does not resolve to a length. */
export function readTokenLength(
  element: Element,
  token: TokenName,
  property: 'font-size' | 'line-height' = 'font-size',
): number {
  return withProbe(element, (probe, style) => {
    if (property === 'line-height') {
      // A unitless line height is relative to the probe's own font size: give it the same scale step.
      probe.style.fontSize = `var(${token.replace('--cc-line-height-', '--cc-font-size-')})`;
      probe.style.lineHeight = `var(${token})`;
      return Number.parseFloat(style.lineHeight);
    }
    probe.style.fontSize = `var(${token})`;
    return Number.parseFloat(style.fontSize);
  });
}

/** A token's computed value as written (a font stack), trimmed. */
export function readTokenValue(element: Element, token: TokenName): string {
  return getComputedStyle(element).getPropertyValue(token).trim();
}

const SCHEME_QUERIES = ['(prefers-color-scheme: dark)', '(prefers-contrast: more)', '(forced-colors: active)'];

/** Calls `onChange` whenever the resolved colour scheme can have changed; returns the unsubscribe. */
export function watchColorScheme(onChange: () => void, doc: Document = document): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const view = doc.defaultView;
  const queries =
    view === null || typeof view.matchMedia !== 'function' ? [] : SCHEME_QUERIES.map((query) => view.matchMedia(query));
  for (const query of queries) query.addEventListener('change', onChange);
  return () => {
    observer.disconnect();
    for (const query of queries) query.removeEventListener('change', onChange);
  };
}
