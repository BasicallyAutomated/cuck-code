/**
 * Button — a labelled action. Interaction visuals come from Pressable (`appearance` = variant); this module
 * adds geometry only. `loading` keeps the button focusable (aria-disabled + aria-busy), so a keyboard user's
 * focus never drops while the action runs.
 */
import type { ButtonProps, ControlSize } from '../types.ts';
import type { IconSize } from '../contract/app-contract.generated.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import { Spinner } from '../Spinner/Spinner.tsx';
import styles from './Button.module.css';

const ICON_SIZE: Readonly<Record<ControlSize, IconSize>> = { sm: 'sm', md: 'sm', lg: 'md' };

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  icon,
  iconPosition = 'start',
  loading = false,
  disabled = false,
  type = 'button',
  fullWidth = false,
  touch = false,
  align = 'center',
  ref,
  ...rest
}: ButtonProps) {
  const iconSize = ICON_SIZE[size];
  const startIcon = icon !== undefined && iconPosition === 'start' ? <Icon name={icon} size={iconSize} /> : null;
  const endIcon = icon !== undefined && iconPosition === 'end' ? <Icon name={icon} size={iconSize} /> : null;
  return (
    <Pressable
      {...rest}
      ref={ref}
      type={type}
      appearance={variant}
      data-ui="button"
      disabled={disabled || loading}
      focusableWhenDisabled={loading}
      aria-busy={loading || undefined}
      className={cx(
        styles['button'],
        styles[size],
        fullWidth && styles['full-width'],
        touch && styles['touch'],
        align === 'start' && styles['start'],
      )}
    >
      {loading ? <Spinner size={iconSize} /> : startIcon}
      <span className={styles['label']}>{children}</span>
      {loading ? null : endIcon}
    </Pressable>
  );
}
