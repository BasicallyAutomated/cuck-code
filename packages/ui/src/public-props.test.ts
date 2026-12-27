/**
 * Type test: no public UI prop can restyle a library component (no `className`, `style` or `render`), so
 * changing a component's stylesheet changes it everywhere. The single exception is ScrollAreaViewportProps:
 * a virtualizer must position its scroller through `style` — and only `style`: it takes no class, role or
 * click handler (so it cannot become a restyled, clickable non-Pressable). Checked by tsc (`expectTypeOf` is
 * erased at runtime), over every component the library exports — a new component is covered automatically.
 */
import { describe, expectTypeOf, it } from 'vitest';
import type * as Ui from './index.ts';
import type * as Contract from './types.ts';

type Exports = typeof import('./index.ts');
type Restyle = 'className' | 'style' | 'render';

type PropsOf<F> = F extends (props: infer P) => unknown ? P : never;
type ComponentNames = {
  [K in keyof Exports]: Exports[K] extends (...args: never[]) => unknown ? K : never;
}[keyof Exports];

/** Components whose props accept a restyle hook. */
type Offenders = {
  [K in ComponentNames]: [Extract<keyof PropsOf<Exports[K]>, Restyle>] extends [never] ? never : K;
}[ComponentNames];

type ContractProps =
  | Contract.ButtonProps
  | Contract.IconButtonProps
  | Contract.ComposerActionProps
  | Contract.ComposerFieldProps
  | Contract.LinkProps
  | Contract.NavItemProps
  | Contract.IconProps
  | Contract.BrandMarkProps
  | Contract.TextProps
  | Contract.HeadingProps
  | Contract.BadgeProps
  | Contract.AvatarProps
  | Contract.KbdProps
  | Contract.SpinnerProps
  | Contract.SwellIndicatorProps
  | Contract.WatcherProps
  | Contract.WordmarkProps
  | Contract.SkeletonProps
  | Contract.DividerProps
  | Contract.VisuallyHiddenProps
  | Contract.CodeBlockProps
  | Contract.TableProps
  | Contract.TableSectionProps
  | Contract.TableCellProps
  | Contract.StackProps
  | Contract.InlineProps
  | Contract.GridProps
  | Contract.BoxProps
  | Contract.CardProps
  | Contract.EmptyStateProps
  | Contract.ErrorStateProps
  | Contract.StateViewProps<string>
  | Contract.PageEdgeProps
  | Contract.TextAreaProps
  | Contract.TextFieldProps
  | Contract.SelectProps<string>
  | Contract.CheckboxProps
  | Contract.SwitchProps
  | Contract.SegmentedControlProps<string>
  | Contract.TabsProps<string>
  | Contract.DialogProps
  | Contract.MenuProps
  | Contract.TooltipProps
  | Contract.PopoverProps
  | Contract.ScrollAreaProps
  | Contract.VirtualListProps<string>
  | Contract.SettingsSectionProps
  | Contract.SettingRowProps
  | Contract.UiProviderProps;

type HasRestyle<P> = P extends unknown ? ([Extract<keyof P, Restyle>] extends [never] ? never : P) : never;

describe('public UI props', () => {
  it('no exported component accepts className, style or render — except the virtualizer scroller', () => {
    expectTypeOf<Exclude<Offenders, 'ScrollAreaViewport'>>().toEqualTypeOf<never>();
    expectTypeOf<Offenders>().toEqualTypeOf<'ScrollAreaViewport'>();
  });

  it('no contract prop type accepts a restyle hook', () => {
    expectTypeOf<HasRestyle<ContractProps>>().toEqualTypeOf<never>();
  });

  it('the scroller exception carries style (Virtuoso positions it) and a ref, but no class, role or click', () => {
    expectTypeOf<Contract.ScrollAreaViewportProps>().toHaveProperty('style');
    expectTypeOf<Contract.ScrollAreaViewportProps>().toHaveProperty('ref');
    // The handlers a virtualizer's owner needs stay (ChatTimeline's follow/keyboard logic).
    expectTypeOf<Contract.ScrollAreaViewportProps>().toHaveProperty('onScroll');
    expectTypeOf<Contract.ScrollAreaViewportProps>().toHaveProperty('onKeyDown');
    expectTypeOf<Contract.ScrollAreaViewportProps>().toHaveProperty('onFocus');
    type Banned = 'className' | 'role' | 'onClick' | 'dangerouslySetInnerHTML' | 'render';
    expectTypeOf<Extract<keyof Contract.ScrollAreaViewportProps, Banned>>().toEqualTypeOf<never>();
  });

  it('text props are catalog text, not plain strings', () => {
    expectTypeOf<string>().not.toExtend<Ui.ButtonProps['children']>();
    expectTypeOf<string>().not.toExtend<Ui.IconButtonProps['label']>();
    expectTypeOf<Ui.CopyText>().toExtend<Ui.IconButtonProps['label']>();
  });
});
