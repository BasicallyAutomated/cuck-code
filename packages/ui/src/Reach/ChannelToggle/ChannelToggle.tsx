/**
 * ChannelToggle — one cell of a preferences matrix (ChannelToggleProps): Base UI's checkbox through Pressable (the
 * `control` look every checkbox shares), named by `label` with no visible words, busy while saving and "Not
 * available" when the channel cannot be used.
 */
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox';
import { t } from '../../adapters/strings.ts';
import type { ChannelToggleProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import styles from './ChannelToggle.module.css';

export function ChannelToggle({
  label,
  checked,
  onChange,
  disabled = false,
  pending = false,
  unavailable = false,
}: ChannelToggleProps) {
  const off = disabled || unavailable;
  const name = unavailable ? `${label} (${t('ui.reach.matrix.unavailable')})` : label;
  return (
    <span className={styles['channel-toggle']} data-ui="channel-toggle" data-pending={pending || undefined}>
      <BaseCheckbox.Root
        checked={unavailable ? false : checked}
        onCheckedChange={(next) => {
          // While saving, a second change waits for the first (the cell shows the asked-for value).
          if (!pending) onChange(next);
        }}
        disabled={off}
        nativeButton
        render={
          <Pressable
            appearance="control"
            data-ui="checkbox"
            className={styles['box']}
            aria-label={name}
            aria-busy={pending || undefined}
          />
        }
      >
        <BaseCheckbox.Indicator className={styles['indicator']}>
          <Icon name="check" size="sm" />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
    </span>
  );
}
