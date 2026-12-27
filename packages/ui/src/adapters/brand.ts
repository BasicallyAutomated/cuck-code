/**
 * The brand facts the kit needs and does not own (A1.11): the logo art, the wordmark, which icon family to draw, and the
 * scrollbar strategy for engines without `scrollbar-color`. A host installs them once, before the kit loads
 * (the app in `src/app/boot-lang.ts`; AutoHUB's plugin from its own brand); a host that installs nothing
 * gets no logo, the brand glyph set and the native scrollbar. The kit imports no brand file and no generated asset.
 */
/** How the wordmark is set (`Wordmark`): its two words, and where the mark stands in for the O of the second. */
export interface KitWordmark {
  /** The first word, in the text ink ('Cuck'). */
  readonly lead: string;
  /** The second word, in the red thread ('CODE'); its first O is the one the mark may replace. */
  readonly tail: string;
  /** `large`: the mark is the O on large appearances only; `always`: on every wordmark; `never`: plain letters. */
  readonly eyeO: 'large' | 'always' | 'never';
}

export interface KitBrand {
  /** URL of the logo for light surfaces; '' draws no logo. */
  readonly logoUrl: string;
  /** URL of the logo for dark surfaces. */
  readonly logoDarkUrl: string;
  /** `brand` draws a name with the brand's own glyph when it has one; `base` always draws the base set. */
  readonly iconFamily: 'brand' | 'base';
  /** What `html[data-scrollbars]` is set to (styles/scrollbars.css reads it). */
  readonly scrollbarStrategy: 'webkit-pseudo' | 'native';
  /** The wordmark; absent: `Wordmark` draws nothing. */
  readonly wordmark?: KitWordmark;
}

const DEFAULT_BRAND: KitBrand = { logoUrl: '', logoDarkUrl: '', iconFamily: 'brand', scrollbarStrategy: 'native' };

let installed: KitBrand = DEFAULT_BRAND;

/** Installs the host's brand facts. Call before the kit's modules load: the icon family is read when `Icon` loads. */
export function installKitBrand(brand: KitBrand): void {
  installed = brand;
}

export function kitBrand(): KitBrand {
  return installed;
}
