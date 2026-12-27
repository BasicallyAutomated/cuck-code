/**
 * Runtime reads of length tokens for the few APIs that take numbers instead of CSS (Base UI positioner
 * offsets). Reading the generated custom property keeps the brand file the single source: a rebrand or a
 * changed root font size (200% text) flows through without a literal in TS.
 */
const ROOT_FONT_FALLBACK = 16;

function fontSizeOf(element: Element): number {
  const size = Number.parseFloat(getComputedStyle(element).fontSize);
  return Number.isFinite(size) ? size : ROOT_FONT_FALLBACK;
}

/** A `--token` holding a length (`px`, `rem`, `em` or unitless) resolved to CSS pixels; 0 when unset. */
export function readLengthToken(name: `--${string}`, element: Element = document.documentElement): number {
  const raw = getComputedStyle(element).getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 0;
  if (raw.endsWith('rem')) return value * fontSizeOf(document.documentElement);
  if (raw.endsWith('em')) return value * fontSizeOf(element);
  return value;
}

/** Gap between an anchor and its floating popup (Base UI `sideOffset`), from the spacing scale. */
export const popupSideOffset = (): number => readLengthToken('--cc-space-2');
