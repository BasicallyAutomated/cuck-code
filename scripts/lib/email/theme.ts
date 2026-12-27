/**
 * The email theme: every visual value the email blocks use, derived from brand/brand.config.ts (colours as opaque
 * hex per scheme, type steps, spacing, radii and weights converted to px — mail clients ignore rem and custom
 * properties). Blocks (./blocks.ts) read only this; they hold no style values of their own.
 *
 * The only constants here are mail-client constraints, not design choices: the 600 px content cap (what every
 * client renders without horizontal scrolling) and the 1 px hairline.
 */
import type { BrandConfig, SchemeColor } from '../../../brand/types.ts';
import { composite, mustParseColor, toHex, type Rgba } from '../../../tools/vite-plugin-brand/color.ts';

export type Scheme = 'light' | 'dark';

/** Colour roles the emails use (brand `color.*` keys). */
export const EMAIL_ROLES = [
  'bg',
  'surface',
  'border',
  'fg',
  'fgMuted',
  'fgSubtle',
  'accent',
  'accentFg',
  'codeBg',
  'codeFg',
] as const;
export type EmailRole = (typeof EMAIL_ROLES)[number];

export type EmailPalette = Readonly<Record<Scheme, Readonly<Record<EmailRole, string>>>>;

/** Text / background pairs that must reach WCAG AA (4.5:1) in both schemes (`pnpm build:email --check`). */
export const EMAIL_CONTRAST_PAIRS: readonly (readonly [EmailRole, EmailRole])[] = [
  ['fg', 'surface'],
  ['fgMuted', 'surface'],
  ['accent', 'surface'],
  ['fgSubtle', 'bg'],
  ['accent', 'bg'],
  ['accentFg', 'accent'],
  ['codeFg', 'codeBg'],
];

/** Mail-client constraints (not design values). */
export const EMAIL_LIMITS = {
  /** Content width every client shows without scrolling. */
  maxWidthPx: 600,
  /** Rules and card edges. */
  hairline: '1px',
  /** Below this viewport width the card's padding tightens. */
  narrowViewportPx: 620,
  /** Gmail clips a message body larger than this (102 KB); `--check` keeps every rendered email under it. */
  clipBytes: 102 * 1024,
} as const;

/** A text style: font stack, size, line height, weight and colour role. */
export interface TextStyle {
  readonly font: string;
  readonly size: string;
  readonly line: string;
  readonly weight: string;
  readonly letterSpacing: string;
  readonly role: EmailRole;
}

export type TextStyleName = 'wordmark' | 'heading' | 'body' | 'muted' | 'strong' | 'small' | 'button' | 'code';

export type SpaceName = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface EmailTheme {
  readonly palette: EmailPalette;
  readonly text: Readonly<Record<TextStyleName, TextStyle>>;
  readonly space: Readonly<Record<SpaceName, string>>;
  readonly radius: { readonly control: string; readonly panel: string };
  /** The hosted logo's height (the wordmark's line height). */
  readonly logoHeight: string;
}

/** Opaque colour (a translucent one is composited over the scheme's background). */
function opaque(value: string, under: Rgba | undefined): Rgba {
  const color = mustParseColor(value);
  return color.a < 1 && under !== undefined ? composite(color, under) : color;
}

export function emailPalette(brand: BrandConfig): EmailPalette {
  const colors = brand.color as unknown as Readonly<Record<EmailRole, SchemeColor>>;
  const scheme = (which: Scheme): Record<EmailRole, string> => {
    const bg = opaque(colors.bg[which], undefined);
    const entries = EMAIL_ROLES.map((role) => [role, toHex(opaque(colors[role][which], bg))] as const);
    return Object.fromEntries(entries) as Record<EmailRole, string>;
  };
  return { light: scheme('light'), dark: scheme('dark') };
}

const REM_PX = 16;

/** A brand length in px: `0.9375rem` → `15px`, `0` → `0px`; em values (letter spacing) pass through. */
export function toPx(length: string): string {
  const match = /^(-?\d*\.?\d+)(rem|px|em)?$/.exec(length.trim());
  if (match === null) throw new Error(`email theme: cannot convert '${length}' to px`);
  if (match[2] === 'em') return length.trim();
  const value = Number(match[1]) * (match[2] === 'rem' ? REM_PX : 1);
  return `${String(Math.round(value * 100) / 100)}px`;
}

/** A CSS font stack from the brand's system fallbacks (a web font would be an external request). */
function fontStack(families: readonly string[]): string {
  return families.map((family) => (/[\s\d]/.test(family) ? `'${family}'` : family)).join(',');
}

export function emailTheme(brand: BrandConfig): EmailTheme {
  const { typography: type } = brand;
  const fonts = {
    sans: fontStack(type.fonts.sans.fallback),
    mono: fontStack(type.fonts.mono.fallback),
    display: fontStack(type.fonts.display.fallback),
  };
  const style = (
    font: keyof typeof fonts,
    step: keyof typeof type.scale,
    weight: keyof typeof type.weight,
    role: EmailRole,
    letterSpacing: keyof typeof type.letterSpacing = 'normal',
  ): TextStyle => ({
    font: fonts[font],
    size: toPx(type.scale[step].size),
    line: toPx(type.scale[step].lineHeight),
    weight: String(type.weight[weight]),
    letterSpacing: toPx(type.letterSpacing[letterSpacing]),
    role,
  });
  const radius = (role: keyof BrandConfig['radiusRoles']): string => toPx(brand.radius[brand.radiusRoles[role]]);
  return {
    palette: emailPalette(brand),
    text: {
      wordmark: style('display', 'xl', 'bold', 'accent', 'tight'),
      heading: style('display', '2xl', 'bold', 'fg', 'tight'),
      body: style('sans', 'md', 'regular', 'fg'),
      muted: style('sans', 'md', 'regular', 'fgMuted'),
      strong: style('sans', 'md', 'semibold', 'fg'),
      small: style('sans', 'sm', 'regular', 'fgSubtle'),
      button: style('sans', 'md', 'semibold', 'accentFg'),
      code: style('mono', '3xl', 'bold', 'codeFg', 'wide'),
    },
    space: {
      xs: toPx(brand.space['2']),
      sm: toPx(brand.space['3']),
      md: toPx(brand.space['4']),
      lg: toPx(brand.space['6']),
      xl: toPx(brand.space['8']),
    },
    radius: { control: radius('control'), panel: radius('panel') },
    logoHeight: toPx(type.scale.xl.lineHeight),
  };
}
