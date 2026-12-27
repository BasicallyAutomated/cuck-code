/**
 * Strict CSS color parsing + the color math the brand system needs (OKLab mixing, alpha compositing,
 * WCAG 2.x contrast). Dependency-free and environment-neutral: used by the token generator, the
 * brand schema (contrast table) and the generated icon.
 *
 * Accepted syntax (CSS Color 4, sRGB-addressable spaces only): `transparent`, hex (#rgb, #rgba,
 * #rrggbb, #rrggbbaa), rgb()/rgba(), hsl()/hsla() (legacy comma and modern space syntax, optional
 * `/ alpha`), hwb(), oklab(), oklch(). Named colors, `currentColor`, `none` components, lab()/lch()/
 * color() and relative color syntax are rejected on purpose: every token is emitted as normalized sRGB
 * hex so Chromium, WebKit and Gecko paint identical pixels and nothing in a brand value reaches CSS
 * verbatim.
 */

/** sRGB color with gamma-encoded channels in [0, 1] (may exceed the range before clipping) and alpha in [0, 1]. */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface ParsedColor extends Rgba {
  /** False when an oklab()/oklch() value lies outside sRGB (it is clipped on output). */
  readonly inGamut: boolean;
}

export type ParseResult =
  { readonly ok: true; readonly color: ParsedColor } | { readonly ok: false; readonly error: string };

const NUMBER = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const NUMBER_RE = new RegExp(`^${NUMBER}$`, 'i');
const PERCENT_RE = new RegExp(`^(${NUMBER})%$`, 'i');
const ANGLE_RE = new RegExp(`^(${NUMBER})(deg|grad|rad|turn)?$`, 'i');
const FUNCTION_RE = /^([a-z]+)\((.*)\)$/is;
const GAMUT_EPSILON = 1e-4;

const SUPPORTED = 'use hex, rgb(), hsl(), hwb(), oklab(), oklch() or transparent';

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

function fail(error: string): ParseResult {
  return { ok: false, error };
}

function parseNumber(token: string): number | null {
  return NUMBER_RE.test(token) ? Number(token) : null;
}

function parsePercent(token: string): number | null {
  const match = PERCENT_RE.exec(token);
  return match?.[1] === undefined ? null : Number(match[1]) / 100;
}

/** Angle in degrees. Unitless numbers are degrees (CSS Color 4). */
function parseAngle(token: string): number | null {
  const match = ANGLE_RE.exec(token);
  if (match?.[1] === undefined) return null;
  const value = Number(match[1]);
  switch ((match[2] ?? 'deg').toLowerCase()) {
    case 'grad':
      return value * 0.9;
    case 'rad':
      return (value * 180) / Math.PI;
    case 'turn':
      return value * 360;
    default:
      return value;
  }
}

/** Alpha as number (0–1) or percentage; clamped like CSS does. */
function parseAlpha(token: string | undefined): number | null {
  if (token === undefined) return 1;
  const value = parsePercent(token) ?? parseNumber(token);
  return value === null ? null : clamp01(value);
}

/**
 * Splits function arguments into components + optional alpha. Accepts the legacy comma form
 * (`a, b, c[, alpha]`, only where `legacy` is allowed) and the modern form (`a b c[ / alpha]`).
 */
function splitArgs(body: string, legacy: boolean): { components: string[]; alpha: string | undefined } | null {
  const text = body.trim();
  if (text.includes(',')) {
    if (!legacy || text.includes('/')) return null;
    const parts = text.split(',').map((part) => part.trim());
    if (parts.some((part) => part === '' || /\s/.test(part))) return null;
    if (parts.length !== 3 && parts.length !== 4) return null;
    return { components: parts.slice(0, 3), alpha: parts[3] };
  }
  const [main = '', alpha, ...rest] = text.split('/').map((part) => part.trim());
  if (rest.length > 0 || alpha === '') return null;
  const components = main.split(/\s+/).filter(Boolean);
  if (components.length !== 3) return null;
  return { components, alpha };
}

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const h = (((hue % 360) + 360) % 360) / 30;
  const s = clamp01(saturation);
  const l = clamp01(lightness);
  const amount = s * Math.min(l, 1 - l);
  const channel = (n: number): number => {
    const k = (n + h) % 12;
    return l - amount * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

function hwbToRgb(hue: number, whiteness: number, blackness: number): [number, number, number] {
  const w = clamp01(whiteness);
  const k = clamp01(blackness);
  if (w + k >= 1) {
    const gray = w / (w + k);
    return [gray, gray, gray];
  }
  const [r, g, b] = hslToRgb(hue, 1, 0.5);
  const scale = 1 - w - k;
  return [r * scale + w, g * scale + w, b * scale + w];
}

// ── OKLab (Björn Ottosson, as specified by CSS Color 4) ──────────────────────────────────────────

const toLinear = (c: number): number => {
  const abs = Math.abs(c);
  return abs <= 0.04045 ? c / 12.92 : Math.sign(c) * ((abs + 0.055) / 1.055) ** 2.4;
};

const toGamma = (c: number): number => {
  const abs = Math.abs(c);
  return abs <= 0.0031308 ? c * 12.92 : Math.sign(c) * (1.055 * abs ** (1 / 2.4) - 0.055);
};

export interface Oklab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

export function rgbToOklab(color: Rgba): Oklab {
  const r = toLinear(color.r);
  const g = toLinear(color.g);
  const b = toLinear(color.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToRgb(lab: Oklab): [number, number, number] {
  const l = (lab.l + 0.3963377774 * lab.a + 0.2158037573 * lab.b) ** 3;
  const m = (lab.l - 0.1055613458 * lab.a - 0.0638541728 * lab.b) ** 3;
  const s = (lab.l - 0.0894841775 * lab.a - 1.291485548 * lab.b) ** 3;
  return [
    toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function withGamut(rgb: [number, number, number], a: number): ParsedColor {
  const inGamut = rgb.every((c) => c >= -GAMUT_EPSILON && c <= 1 + GAMUT_EPSILON);
  return { r: rgb[0], g: rgb[1], b: rgb[2], a, inGamut };
}

// ── Parsing ───────────────────────────────────────────────────────────────────────────────────────

function parseHex(hex: string): ParseResult {
  if (!/^[0-9a-f]+$/i.test(hex) || ![3, 4, 6, 8].includes(hex.length)) {
    return fail(`invalid hex color "#${hex}" (expected #rgb, #rgba, #rrggbb or #rrggbbaa)`);
  }
  const full = hex.length <= 4 ? hex.replace(/./g, '$&$&') : hex;
  const byte = (i: number): number => parseInt(full.slice(i * 2, i * 2 + 2), 16) / 255;
  return { ok: true, color: { r: byte(0), g: byte(1), b: byte(2), a: full.length === 8 ? byte(3) : 1, inGamut: true } };
}

function parseRgb(body: string, input: string): ParseResult {
  const args = splitArgs(body, true);
  if (!args) return fail(`invalid rgb() syntax in "${input}"`);
  const legacy = body.includes(',');
  const percents = args.components.map(parsePercent);
  const numbers = args.components.map(parseNumber);
  // Legacy syntax may not mix numbers and percentages; modern syntax may.
  if (legacy && !(percents.every((p) => p !== null) || numbers.every((n) => n !== null))) {
    return fail(`rgb() components must be all numbers or all percentages in "${input}"`);
  }
  const channels: number[] = [];
  for (let i = 0; i < 3; i++) {
    const percent = percents[i];
    const number = numbers[i];
    if (percent !== null && percent !== undefined) channels.push(clamp01(percent));
    else if (number !== null && number !== undefined) channels.push(clamp01(number / 255));
    else return fail(`invalid rgb() component "${args.components[i] ?? ''}" in "${input}"`);
  }
  const alpha = parseAlpha(args.alpha);
  if (alpha === null) return fail(`invalid alpha in "${input}"`);
  return {
    ok: true,
    color: { r: channels[0] ?? 0, g: channels[1] ?? 0, b: channels[2] ?? 0, a: alpha, inGamut: true },
  };
}

function parseHueSpace(name: 'hsl' | 'hwb', body: string, input: string): ParseResult {
  const args = splitArgs(body, name === 'hsl');
  if (!args) return fail(`invalid ${name}() syntax in "${input}"`);
  const [hueToken = '', xToken = '', yToken = ''] = args.components;
  const hue = parseAngle(hueToken);
  const legacy = body.includes(',');
  // Modern hsl() accepts bare numbers (0–100) for s/l; legacy and hwb() require percentages.
  const part = (token: string): number | null =>
    parsePercent(token) ?? (legacy || name === 'hwb' ? null : (parseNumber(token) ?? NaN) / 100);
  const x = part(xToken);
  const y = part(yToken);
  if (hue === null || x === null || y === null || Number.isNaN(x) || Number.isNaN(y)) {
    return fail(`invalid ${name}() components in "${input}"`);
  }
  const alpha = parseAlpha(args.alpha);
  if (alpha === null) return fail(`invalid alpha in "${input}"`);
  const rgb = name === 'hsl' ? hslToRgb(hue, x, y) : hwbToRgb(hue, x, y);
  return { ok: true, color: withGamut(rgb, alpha) };
}

function parseOk(name: 'oklab' | 'oklch', body: string, input: string): ParseResult {
  const args = splitArgs(body, false);
  if (!args) return fail(`invalid ${name}() syntax in "${input}"`);
  const [lToken = '', secondToken = '', thirdToken = ''] = args.components;
  const lightness = parsePercent(lToken) ?? parseNumber(lToken);
  // Percentages for a/b/C map 100% → 0.4 (CSS Color 4 reference ranges).
  const scaled = (token: string): number | null => {
    const percent = parsePercent(token);
    return percent === null ? parseNumber(token) : percent * 0.4;
  };
  const second = scaled(secondToken);
  const third = name === 'oklab' ? scaled(thirdToken) : parseAngle(thirdToken);
  if (lightness === null || second === null || third === null)
    return fail(`invalid ${name}() components in "${input}"`);
  const alpha = parseAlpha(args.alpha);
  if (alpha === null) return fail(`invalid alpha in "${input}"`);
  const l = Math.min(1, Math.max(0, lightness));
  const lab: Oklab =
    name === 'oklab'
      ? { l, a: second, b: third }
      : {
          l,
          a: Math.max(0, second) * Math.cos((third * Math.PI) / 180),
          b: Math.max(0, second) * Math.sin((third * Math.PI) / 180),
        };
  return { ok: true, color: withGamut(oklabToRgb(lab), alpha) };
}

/** Parses a strict CSS color. Never throws. */
export function parseColor(input: string): ParseResult {
  const text = input.trim();
  if (text !== input || text === '') return fail(`invalid color "${input}" (no leading/trailing whitespace allowed)`);
  if (text.toLowerCase() === 'transparent') return { ok: true, color: { r: 0, g: 0, b: 0, a: 0, inGamut: true } };
  if (text.startsWith('#')) return parseHex(text.slice(1));
  const match = FUNCTION_RE.exec(text);
  if (!match) return fail(`unsupported color "${input}" (${SUPPORTED})`);
  const name = (match[1] ?? '').toLowerCase();
  const body = match[2] ?? '';
  if (/[()]/.test(body)) return fail(`nested functions are not allowed in "${input}"`);
  switch (name) {
    case 'rgb':
    case 'rgba':
      return parseRgb(body, input);
    case 'hsl':
    case 'hsla':
      return parseHueSpace('hsl', body, input);
    case 'hwb':
      return parseHueSpace('hwb', body, input);
    case 'oklab':
    case 'oklch':
      return parseOk(name, body, input);
    default:
      return fail(`unsupported color function "${name}()" in "${input}" (${SUPPORTED})`);
  }
}

/** Parses or throws (for generators that run after the schema has validated every color). */
export function mustParseColor(input: string): ParsedColor {
  const result = parseColor(input);
  if (!result.ok) throw new Error(result.error);
  return result.color;
}

// ── Output + math ────────────────────────────────────────────────────────────────────────────────

const hexByte = (value: number): string =>
  Math.round(clamp01(value) * 255)
    .toString(16)
    .padStart(2, '0');

/** Normalized lowercase sRGB hex (`#rrggbb`, or `#rrggbbaa` when not opaque); out-of-gamut channels are clipped. */
export function toHex(color: Rgba): string {
  const alpha = Math.round(clamp01(color.a) * 255);
  return `#${hexByte(color.r)}${hexByte(color.g)}${hexByte(color.b)}${alpha === 255 ? '' : hexByte(color.a)}`;
}

/** Canonical CSS output for a brand color: `transparent` stays readable, everything else becomes hex. */
export function toCssColor(color: Rgba): string {
  return color.a === 0 && color.r === 0 && color.g === 0 && color.b === 0 ? 'transparent' : toHex(color);
}

/**
 * `color-mix(in oklab, base, other <amount>%)` with CSS premultiplied-alpha semantics, precomputed so
 * the emitted token is an absolute color (nested light-dark() inside color-mix() via var() has had
 * engine bugs — see research notes).
 */
export function mixOklab(base: Rgba, other: Rgba, amountPercent: number): Rgba {
  const t = clamp01(amountPercent / 100);
  const alpha = base.a * (1 - t) + other.a * t;
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const p = rgbToOklab(clampRgb(base));
  const q = rgbToOklab(clampRgb(other));
  const lab: Oklab = {
    l: (p.l * base.a * (1 - t) + q.l * other.a * t) / alpha,
    a: (p.a * base.a * (1 - t) + q.a * other.a * t) / alpha,
    b: (p.b * base.a * (1 - t) + q.b * other.a * t) / alpha,
  };
  const [r, g, b] = oklabToRgb(lab);
  return { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: alpha };
}

export function clampRgb(color: Rgba): Rgba {
  return { r: clamp01(color.r), g: clamp01(color.g), b: clamp01(color.b), a: clamp01(color.a) };
}

/** Source-over compositing in gamma-encoded sRGB (what browsers do for normal blending). Result is opaque if `under` is. */
export function composite(over: Rgba, under: Rgba): Rgba {
  const top = clampRgb(over);
  const bottom = clampRgb(under);
  const alpha = top.a + bottom.a * (1 - top.a);
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const blend = (fg: number, bg: number): number => (fg * top.a + bg * bottom.a * (1 - top.a)) / alpha;
  return { r: blend(top.r, bottom.r), g: blend(top.g, bottom.g), b: blend(top.b, bottom.b), a: alpha };
}

/** WCAG 2.x relative luminance of an (assumed opaque) sRGB color. */
export function relativeLuminance(color: Rgba): number {
  const c = clampRgb(color);
  const lin = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** WCAG 2.x contrast ratio (1–21) between two opaque colors. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * The color as CSS `oklch()` text (lightness in %, chroma and hue rounded for reading; hue 0 for greys), with the
 * alpha when it is not opaque. For display (the gallery's Brand section), never for emitting tokens: those are hex.
 */
export function toOklch(color: Rgba): string {
  const { l, a, b } = rgbToOklab(clampRgb(color));
  const chroma = Math.hypot(a, b);
  const round = (value: number, digits: number): string => String(Number(value.toFixed(digits)));
  const hue = chroma < 0.0005 ? 0 : (Math.atan2(b, a) * 180) / Math.PI;
  const alpha = clamp01(color.a);
  const body = `${round(l * 100, 1)}% ${round(chroma, 3)} ${round((hue + 360) % 360, 1)}`;
  return `oklch(${body}${alpha === 1 ? '' : ` / ${round(alpha, 2)}`})`;
}
