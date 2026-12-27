/**
 * Hand-written "use for" notes for the generated tables in docs/design-bible/ (scripts/docs-gen.ts). Each map is
 * keyed by the brand contract's own key type, so adding a role, step or layer to brand/types.ts fails typecheck
 * here until its usage is written down: the bible cannot silently fall behind the token vocabulary.
 *
 * Usage only, never values: values live in brand/brand.config.ts, so a rebrand never touches the bible.
 * Keep each note to one line. Backticked names are checked by `pnpm check:docs` like the rest of the bible.
 */
import type {
  ColorRole,
  DurationStep,
  EasingStep,
  RadiusRole,
  ShadowStep,
  SpaceStep,
  TypeScaleStep,
  ZLayer,
} from '../../brand/types.ts';
import type { LayoutLengthField } from '../../tools/vite-plugin-brand/roles.ts';

export const COLOR_ROLE_USAGE: Readonly<Record<ColorRole, string>> = {
  bg: 'The page itself: behind everything, and the native window background. The default text surface.',
  surface: 'The floating shell panels (main, sidebar) that sit on the sky.',
  surfaceRaised: 'Things lifted off a panel: cards, tiles, dialogs, menus, popovers, toasts, the composer pill.',
  surfaceSunken: 'The sky between floating panels, wells (empty-state icon, keycaps, meter tracks), skeletons.',
  border: 'Quiet hairlines: dividers, table rules, chart gridlines. Never the only edge of a control.',
  borderStrong: 'Edges a user must see to operate something: field outlines, switch tracks, checkbox boxes.',
  fg: 'Primary ink: body text, headings, icons beside text.',
  fgMuted: 'Secondary ink: descriptions, metadata, captions, inactive navigation labels.',
  fgSubtle: 'Tertiary ink: axis ticks, timestamps, placeholders. Still body-contrast; never for required text alone.',
  accent: 'The one emphasis: primary action fill, links, the selected-row tick.',
  accentFg: 'Text and icons drawn on an `accent` fill (primary button label, the round send action).',
  accentSubtle: 'A soft tint: pressed toggles, selected and current rows, the current nav pill, accent badges.',
  danger: 'Destructive actions and error ink (error icons, failed status).',
  dangerFg: 'Text and icons on a `danger` fill (the danger button).',
  dangerSubtle: 'Tint behind danger callouts, tiles and badges.',
  success: 'Success ink: completed status, good-news change on a Stat.',
  successSubtle: 'Tint behind success callouts, tiles and badges.',
  warning: 'Warning ink: caution status and icons.',
  warningSubtle: 'Tint behind warning callouts, tiles and badges.',
  focusRing: 'The keyboard focus ring only (through `--focus-ring-color`). Never decoration.',
  selection: 'Selected text highlight (::selection) only.',
  overlay: 'The scrim behind modal dialogs, drawers and sheets.',
  scrollbarThumb: 'Scrollbar thumb (styled once, in packages/ui/src/styles/scrollbars.css).',
  scrollbarThumbHover: 'Scrollbar thumb under the pointer.',
  scrollbarTrack: 'Scrollbar track.',
  messageUser: "The user's own message bubble.",
  messageUserFg: "Text in the user's message bubble.",
  messageAssistant: 'Behind assistant replies (they sit open on the page, without a bubble).',
  codeBg: 'Code blocks and inline code.',
  codeFg: 'Unhighlighted code text on `codeBg`.',
  motif:
    "The red thread: a brand glyph's accent detail, the mark's iris (the watcher's pupil), the wordmark's CODE. Never body text.",
};

export const TYPE_STEP_USAGE: Readonly<Record<TypeScaleStep, string>> = {
  xs: 'Tile descriptions, chart ticks, badges, fine print. Never body text.',
  sm: 'Secondary UI: metadata, help text, the streaming label, compact lists.',
  md: 'Body text and controls (the default).',
  lg: 'Lead text, empty-state titles, `Heading level={3}`.',
  xl: 'Every page title (the `Heading level={1}` default) and section titles (`Heading level={2}` default).',
  '2xl': 'No default: a display heading between a page title and the 3xl moments (rare). Never a page title.',
  '3xl': 'Display moments only: the welcome title, `Stat` headline figures.',
};

export const SPACE_STEP_USAGE: Readonly<Record<SpaceStep, string>> = {
  '0': 'Reset only.',
  '0.5': 'Hairline nudges: between a title and its subtitle in one block.',
  '1': 'Icon to its label inside small controls.',
  '1.5': 'Tight clusters inside one control (badge padding, chips).',
  '2': 'Between closely related items: label to field, lines of metadata.',
  '3': 'Between items in a list or a row of controls.',
  '4': 'The default gap: between blocks in a panel, page inline padding on compact.',
  '5': 'Tile padding; between groups inside a card.',
  '6': 'Page inline padding on medium and expanded; between sections.',
  '8': 'Between major page sections; the bottom breathing room of a scrolling page.',
  '10': 'Empty-state block padding; generous separation before a footer.',
  '12': 'Hero spacing (the welcome screen).',
  '16': 'The largest pause: only around a lone, centred moment.',
};

export const RADIUS_ROLE_USAGE: Readonly<Record<RadiusRole, string>> = {
  inline: 'Small marks inside text and controls: keycaps, inline code, checkboxes, tooltips, link focus.',
  control: 'Buttons, icon buttons, segmented controls, menu items, navigation items.',
  field: 'Text fields, text areas, selects.',
  container: 'Blocks inside content: cards, tiles, code blocks, tables, settings sections, skeleton blocks.',
  message: "The user's message bubble.",
  overlay: 'Small floating surfaces: menus, popovers, toasts.',
  panel: 'Large surfaces: the floating shell panels, dialogs, drawers, sheets.',
  pill: 'Fully rounded ends: badges, chips, pill selections, the round composer action.',
};

export const SHADOW_STEP_USAGE: Readonly<Record<ShadowStep, string>> = {
  sm: 'Resting lift: cards, tiles, settings sections.',
  md: 'The floating-panel cloud: shell panels, the composer pill, menus, popovers, toasts.',
  lg: 'Highest: dialogs, drawers, sheets.',
};

export const Z_LAYER_USAGE: Readonly<Record<ZLayer, string>> = {
  sticky: 'The page header and in-page floating buttons ("Jump to latest").',
  drawer: 'Navigation drawers and bottom sheets.',
  overlay: 'Modal dialogs, their scrim, and the skip link.',
  popover: 'Menus and popovers.',
  toast: 'The toast stack.',
  tooltip: 'Tooltips: above everything.',
};

export const DURATION_USAGE: Readonly<Record<DurationStep, string>> = {
  fast: 'Hover and press feedback; menus, popovers and tooltips; stagger offsets.',
  base: 'Dialogs, drawers, sheets and toasts entering or leaving; a picture fading in.',
  slow: 'Arrivals that should be noticed calmly: a new message gliding in.',
};

export const EASING_USAGE: Readonly<Record<EasingStep, string>> = {
  standard: 'Most transitions (state changes, scrims).',
  emphasized: 'Dialogs, drawers and sheets entering.',
  exit: 'Any popup leaving.',
  glide:
    'Things that arrive and settle (a new message). May overshoot slightly; this brand sets it to the standard curve.',
};

export const LOOP_USAGE: Readonly<Record<'drift' | 'breath', string>> = {
  drift: "One cycle of a slow motion loop (the voice mode's waves). Zeroed under reduced motion.",
  breath: 'One cycle of the opacity-only pulse that replaces motion under reduced motion. Opacity only.',
};

export const LAYOUT_USAGE: Readonly<Record<LayoutLengthField | 'minRowEstimatePx', string>> = {
  navRailWidth: 'Width of the navigation rail (medium, expanded).',
  sidebarWidth: 'Width of the sidebar column (expanded) and the navigation drawer.',
  contentMaxWidth: 'Reading measure: the message column, settings, dialogs (fractions of it).',
  headerHeight: 'Page header height; sticky offsets.',
  bottomTabsHeight: 'Compact bottom tab bar height.',
  composerMaxHeight: 'How tall the composer grows before it scrolls.',
  historyLoaderHeight: 'Constant height of the history loader (no jumps when its state changes).',
  touchTarget: 'Minimum size of every pressable control on coarse pointers.',
  panelGap: 'The strip of sky around and between the floating panels (medium, expanded).',
  minRowEstimatePx: 'Minimum message row height (exposed as `--layout-min-row`); drives paging and chart height.',
};
