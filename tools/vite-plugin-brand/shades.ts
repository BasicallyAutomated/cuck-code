/**
 * Derived interaction shades (`--color-<role>-hover` / `-active`): `derive.hoverMix` / `derive.activeMix`
 * percent of `fg` mixed into the base color in OKLab, per scheme. One implementation shared by the token
 * generator (what is painted) and the brand schema's contrast policy (what is checked), so the two cannot
 * disagree about a shade.
 */
import type { BrandConfig, SchemeColor } from '../../brand/types.ts';
import { mixOklab, mustParseColor, type Rgba } from './color.ts';
import type { DERIVED_SHADE_ROLES } from './roles.ts';

export const INTERACTION_STATES = ['hover', 'active'] as const;
export type InteractionState = (typeof INTERACTION_STATES)[number];
export type DerivedShadeRole = (typeof DERIVED_SHADE_ROLES)[number];

export function shadeAmount(brand: BrandConfig, state: InteractionState): number {
  return state === 'hover' ? brand.derive.hoverMix : brand.derive.activeMix;
}

/** The shade as painted (before compositing). Throws on unparseable colors: validate the brand first. */
export function derivedShade(
  brand: BrandConfig,
  role: DerivedShadeRole,
  state: InteractionState,
  scheme: keyof SchemeColor,
): Rgba {
  return mixOklab(
    mustParseColor(brand.color[role][scheme]),
    mustParseColor(brand.color.fg[scheme]),
    shadeAmount(brand, state),
  );
}
