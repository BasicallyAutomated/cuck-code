/**
 * Popout presets: one config object per kind of non-intrusive overlay. Every floating part of the library reads
 * its behaviour from here (Popover, Tooltip, HoverCard, Menu, ContextMenu, the mention and slash lists, the tour's
 * coach marks), and `<Popout preset="…">` gives a feature the same behaviour with its own content. A preset is
 * overridable field by field: `<Popout preset="info" config={{ size: 'md' }}>`, or a new named preset made with
 * `definePopoutPreset('info', { … })`. Adding one to the registry: docs/recipes/add-an-overlay-preset.md.
 *
 * `engine` picks the Base UI part behind it (each brings its own semantics):
 *  - `popover`: a non-modal dialog (the default; Popout's own);
 *  - `menu`: a menu of `MenuItemSpec`s (arrow keys, typeahead), from a button or a context-click;
 *  - `tooltip`: a text hint that names nothing new (Tooltip); never interactive;
 *  - `preview`: a link's preview card (HoverCard);
 *  - `suggest`: a list under a caret that never takes focus (MentionSuggest, SlashCommandMenu, PromptSuggest).
 */
import { BASE, COACHMARK_PRESET, POPOVER_PRESET, TOOLTIP_PRESET } from './preset-base.ts';
import type {
  PopoutConfig,
  PopoutDismiss,
  PopoutEngine,
  PopoutPin,
  PopoutPresetName,
  PopoutTrigger,
} from '../types.ts';

export type { PopoutConfig, PopoutEngine, PopoutPin, PopoutPresetName, PopoutTrigger };

const HINT_DISMISS: PopoutDismiss = { outside: true, escape: true, blur: true };
/** A form or AI output keeps what was typed or made: a stray click outside does not throw it away. */
const KEEP_DISMISS: PopoutDismiss = { outside: false, escape: true, blur: false };

/** The registry. Keys are the preset names `<Popout preset>` takes. Add new ones above the anchor. */
export const POPOUT_PRESETS = {
  popover: POPOVER_PRESET,
  tooltip: TOOLTIP_PRESET,
  coachmark: COACHMARK_PRESET,
  /** An interactive tooltip (links, a button): hover or keyboard focus, focus stays on the trigger. */
  'tooltip-rich': {
    ...BASE,
    triggers: ['hover', 'focus'],
    placement: { side: 'top' },
    size: 'sm',
    dismiss: HINT_DISMISS,
    initialFocus: false,
    returnFocus: false,
    closeButton: false,
  },
  /** The "?" help bubble beside a label. */
  info: { ...BASE, placement: { side: 'bottom', align: 'start' }, size: 'sm' },
  /** A menu of actions (MenuItemSpec) from a button. */
  menu: {
    ...BASE,
    engine: 'menu',
    placement: { align: 'start' },
    arrow: false,
    closeButton: false,
    phone: 'popout',
    ui: 'menu',
  },
  /** The same menu from a right click, a long press or Shift+F10 on an area. */
  'context-menu': {
    ...BASE,
    engine: 'menu',
    triggers: ['context', 'long-press'],
    arrow: false,
    closeButton: false,
    phone: 'popout',
    ui: 'context-menu',
  },
  /** A mini edit form in place (rename, a link, a note): a stray click outside keeps what was typed. */
  form: { ...BASE, placement: { align: 'start' }, arrow: false, size: 'md', dismiss: KEEP_DISMISS },
  /** A hover card for any resource (a file, a task, a person): hover or focus; pin it to keep it. */
  preview: {
    ...BASE,
    triggers: ['hover', 'focus'],
    size: 'md',
    dismiss: HINT_DISMISS,
    initialFocus: false,
    closeButton: false,
    pin: 'float-dock',
    hoverDelay: 600,
    hoverCloseDelay: 300,
  },
  /** Pops out of a tab or a toolbar item, below it. */
  'from-tab': { ...BASE, placement: { side: 'bottom', align: 'start' }, size: 'md', pin: 'float-dock' },
  /** Pops out of a navigation rail item, beside the rail toward the page. */
  'from-rail': { ...BASE, placement: { side: 'end', align: 'end' }, size: 'md', pin: 'float-dock' },
  /**
   * The inline output of an AI action (Wave 6U): a placeholder. It opens by the program, keeps focus where the user
   * is, and stays until dismissed; 6U adds its body (streaming text, accept/insert/discard actions). Never a Modal.
   */
  'ai-result': {
    ...BASE,
    triggers: ['manual'],
    placement: { side: 'bottom', align: 'start' },
    arrow: false,
    size: 'md',
    dismiss: KEEP_DISMISS,
    initialFocus: false,
    pin: 'float-dock',
    ui: 'ai-result',
  },
  /** HoverCard's: a link's preview card. */
  'hover-card': {
    ...BASE,
    engine: 'preview',
    triggers: ['hover', 'focus'],
    placement: { side: 'bottom' },
    closeButton: false,
    initialFocus: false,
    phone: 'popout',
    hoverDelay: 600,
    hoverCloseDelay: 300,
    ui: 'hover-card',
  },
  /** The list under a caret (mentions, slash commands): never takes focus; flips above when there is no room. */
  suggest: {
    ...BASE,
    engine: 'suggest',
    triggers: ['manual'],
    placement: { side: 'bottom', align: 'start', collision: 'flip-shift' },
    arrow: false,
    initialFocus: false,
    returnFocus: false,
    closeButton: false,
    phone: 'popout',
    ui: 'suggestion-popup',
  },
  // @gen:popout-presets
} as const satisfies Readonly<Record<PopoutPresetName, PopoutConfig>>;

/** A preset by name or as a config, with field overrides applied over it (`placement` merges too). */
export function resolvePopoutPreset(
  preset: PopoutPresetName | PopoutConfig = 'popover',
  overrides?: Partial<PopoutConfig>,
): PopoutConfig {
  const base: PopoutConfig = typeof preset === 'string' ? POPOUT_PRESETS[preset] : preset;
  if (overrides === undefined) return base;
  return { ...base, ...overrides, placement: { ...base.placement, ...overrides.placement } };
}

/** A new preset from an existing one, overriding only what differs (`definePopoutPreset('info', { size: 'md' })`). */
export const definePopoutPreset = (
  base: PopoutPresetName | PopoutConfig,
  overrides: Partial<PopoutConfig>,
): PopoutConfig => resolvePopoutPreset(base, overrides);
