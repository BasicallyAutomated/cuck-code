/**
 * Pressable — the ONLY `<button>` in the app. Every button-like control (Button, IconButton, ComposerAction,
 * menu items, tabs, toggles, switches, checkboxes, dialog/toast/popover closes, disclosure toggles) renders
 * through it, directly or as a Base UI part's `render` element. Its stylesheet owns everything interactive —
 * focus ring, hover/active/pressed/selected/disabled visuals, cursor, touch target, transitions — so one
 * edit to pressable.module.css (or to the tokens it reads) changes every button in the app.
 *
 * Internal to packages/ui/src: features use the components, never this primitive (it accepts className so the
 * library's own composites can add geometry; public props never do).
 */
import type { ButtonHTMLAttributes, MouseEvent, Ref } from 'react';
import { cx } from '../lib/cx.ts';
import styles from './pressable.module.css';

/** Interaction palettes defined once in pressable.module.css. Composites pick one; they never paint states. */
export type PressableAppearance =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'danger'
  /**
   * The composer's send/stop disc: accent-filled in both modes. Disabled, it keeps its round shape at >= 3:1
   * (a borderStrong ring around a sunken fill) instead of fading into the field.
   */
  | 'composer'
  /** Rows in menus, lists and navigation: highlight on hover/keyboard, accent indicator when current. */
  | 'item'
  /** Rail and bottom-tab destinations: the indicator pill around the icon lights on hover and when current. */
  | 'nav'
  /** Tab: underline indicator on the active tab. */
  | 'tab'
  /** Segment of a SegmentedControl, or a radio drawn as one (TextSizeControl): raised surface when pressed or checked. */
  | 'segment'
  /** Checkbox/switch box: filled with the accent when checked. */
  | 'control'
  /** Text-like trigger (disclosures): no fill, focus ring and cursor only. */
  | 'bare';

export interface PressableProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  readonly ref?: Ref<HTMLButtonElement> | undefined;
  readonly type?: 'button' | 'submit' | undefined;
  readonly appearance?: PressableAppearance | undefined;
  /**
   * Inset focus ring, for controls inside scroll containers and popups: an outset ring would be clipped by
   * the scroller's edge (WCAG 2.4.11/2.4.13).
   */
  readonly inset?: boolean | undefined;
  /**
   * Disabled but still focusable (`aria-disabled` instead of `disabled`). Use where the control can become
   * disabled while it holds focus (the composer's send button): a natively disabled button drops focus to
   * <body>, which the focus table forbids.
   */
  readonly focusableWhenDisabled?: boolean | undefined;
  /** Destructive action ink (menu items that delete): danger text in every state. */
  readonly destructive?: boolean | undefined;
  /** The `data-ui` stamp naming the library component (runtime proof that a button came from the library). */
  readonly 'data-ui'?: string | undefined;
}

function preventActivation(event: MouseEvent<HTMLButtonElement>): void {
  event.preventDefault();
}

export function Pressable({
  ref,
  type = 'button',
  appearance = 'bare',
  inset = false,
  focusableWhenDisabled = false,
  destructive = false,
  'data-ui': ui = 'pressable',
  disabled,
  tabIndex,
  className,
  onClick,
  ...rest
}: PressableProps) {
  const softDisabled = disabled === true && focusableWhenDisabled;
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      // Explicit tabIndex normalizes Cocoa WebKit (Safari, WKWebView): without it buttons are skipped by Tab
      // unless macOS "Keyboard navigation" is on, and are never focused by a click (decision in docs/compat.md).
      // Roving parts (tabs, toggles, menu items) pass their own -1/0 through.
      tabIndex={tabIndex ?? 0}
      disabled={softDisabled ? undefined : disabled}
      aria-disabled={softDisabled ? true : rest['aria-disabled']}
      data-ui={ui}
      className={cx(
        styles['pressable'],
        styles[appearance],
        inset && styles['inset'],
        destructive && styles['destructive'],
        className,
      )}
      onClick={softDisabled ? preventActivation : onClick}
    />
  );
}
