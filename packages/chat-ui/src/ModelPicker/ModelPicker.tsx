/**
 * ModelPicker — Base UI Select (the APG select-only combobox: Enter/Space/arrows open it, arrows and typeahead move
 * through the options, Enter picks, Escape closes, focus returns to the trigger). The trigger is a Pressable
 * named by `label` whose text is the chosen model's name; each option is a row in the shared `item` palette with
 * the name, a short description, badges and, for an unavailable model, the reason. Unavailable options stay
 * reachable by the arrow keys (so the reason is read) but cannot be picked.
 */
import { Select } from '@base-ui/react/select';
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { ModelPickerProps } from '@cuckcode/ui/internal/types.ts';
import { Badge } from '@cuckcode/ui/internal/Badge/Badge.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { popupSideOffset } from '@cuckcode/ui/internal/lib/tokens.ts';
import motion from '@cuckcode/ui/internal/primitives/popup-motion.module.css';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import pressable from '@cuckcode/ui/internal/primitives/pressable.module.css';
import styles from './ModelPicker.module.css';

export function ModelPicker({
  label,
  value,
  models,
  onChange,
  placement = 'composer',
  disabled = false,
}: ModelPickerProps) {
  const current = models.find((model) => model.id === value);
  return (
    <Select.Root<string>
      value={value}
      onValueChange={(next) => {
        const model = models.find((candidate) => candidate.id === next);
        if (model !== undefined && model.disabledReason === undefined) onChange(model.id);
      }}
      items={models.map((model) => ({ value: model.id, label: model.name }))}
      disabled={disabled}
    >
      <Select.Trigger
        nativeButton
        aria-label={label}
        render={
          <Pressable appearance="ghost" data-ui="pressable" className={cx(styles['trigger'], styles[placement])} />
        }
      >
        <Select.Value className={styles['value']}>{() => current?.name ?? ''}</Select.Value>
        <Select.Icon className={styles['chevron']}>
          <Icon name="chevronDown" size="sm" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          alignItemWithTrigger={false}
          align="start"
          sideOffset={popupSideOffset}
          className={styles['positioner']}
        >
          <Select.Popup
            className={cx(styles['popup'], motion['scale'], motion['exit'])}
            data-ui="model-picker-popup"
            aria-label={label}
          >
            {models.map((model) => (
              <Select.Item
                key={model.id}
                value={model.id}
                label={model.name}
                disabled={model.disabledReason !== undefined}
                className={cx(pressable['pressable'], pressable['item'], pressable['inset'], styles['option'])}
                data-cue="content"
                data-ui="listbox-option"
              >
                <span className={styles['option-head']}>
                  <Select.ItemText className={styles['name']}>{model.name}</Select.ItemText>
                  {model.badges?.map((badge) => (
                    <Badge key={badge.label} tone={badge.tone ?? 'neutral'}>
                      {badge.label}
                    </Badge>
                  ))}
                  <Select.ItemIndicator className={styles['check']}>
                    <Icon name="check" size="sm" />
                  </Select.ItemIndicator>
                </span>
                {model.description === undefined ? null : (
                  <span className={styles['description']}>{model.description}</span>
                )}
                {model.disabledReason === undefined ? null : (
                  <span className={styles['reason']}>
                    {t('ui.modelPicker.unavailable', { reason: model.disabledReason })}
                  </span>
                )}
              </Select.Item>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
