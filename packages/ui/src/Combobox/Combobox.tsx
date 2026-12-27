/**
 * Combobox — Base UI's combobox (an input with a listbox popup: typing filters, arrow keys move the highlight
 * while focus stays in the input, Enter picks, Escape closes, the list's results are announced) in FieldBase's
 * label/description/error, with a toggle and a clear button through Pressable and the options in the shared
 * `item` palette. `multiple` keeps the choices as chips inside the field (Base UI chips: Backspace in the empty
 * input removes the last one, ArrowLeft from the input's start walks the chips).
 *
 * Async search: with `onQueryChange` the list shows `options` as given (no filtering here), `loading` marks it
 * busy and says so in its status line, and the options the user has chosen are remembered so a later search that
 * leaves them out does not drop their labels. `closeOnPick` (with `multiple`) holds the list's open state here, so a
 * pick closes it.
 */
import { Combobox as BaseCombobox } from '@base-ui/react/combobox';
import { useState } from 'react';
import { t } from '../adapters/strings.ts';
import { LOCALE } from '../strings/locale.ts';
import type { ComboboxOption, ComboboxProps } from '../types.ts';
import chipStyles from '../Chip/Chip.module.css';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { popupSideOffset } from '../lib/tokens.ts';
import { FieldBase } from '../primitives/FieldBase.tsx';
import motion from '../primitives/popup-motion.module.css';
import pressable from '../primitives/pressable.module.css';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './Combobox.module.css';

const labelOf = (option: ComboboxOption): string => option.label;
const sameOption = (a: ComboboxOption, b: ComboboxOption): boolean => a.value === b.value;

export function Combobox(props: ComboboxProps) {
  const {
    label,
    hideLabel,
    description,
    error,
    disabled,
    required,
    id,
    options,
    onQueryChange,
    loading = false,
    emptyLabel,
    loadingLabel,
    placeholder,
    ref,
  } = props;
  // Options the user picked, so their labels survive a search whose results no longer include them.
  const [remembered, setRemembered] = useState<readonly ComboboxOption[]>([]);
  // Whether the list is open: held here only for `closeOnPick` (otherwise Base UI holds it).
  const [open, setOpen] = useState(false);
  const find = (value: string): ComboboxOption | undefined =>
    options.find((option) => option.value === value) ?? remembered.find((option) => option.value === value);
  const selected = (props.multiple === true ? props.value : props.value === null ? [] : [props.value]).flatMap(
    (value) => find(value) ?? [],
  );
  const async = onQueryChange !== undefined;
  const items = async
    ? [...options, ...selected.filter((option) => !options.some((candidate) => sameOption(candidate, option)))]
    : options;

  const remember = (picked: readonly ComboboxOption[]): void => {
    setRemembered((previous) => [
      ...previous.filter((option) => !picked.some((candidate) => sameOption(candidate, option))),
      ...picked,
    ]);
  };

  const status = loading ? (loadingLabel ?? t('ui.combobox.loading')) : null;

  const field = (
    <FieldBase
      data-ui="combobox"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      required={required}
      id={id}
    >
      {({ id: inputId, disabled: fieldDisabled, required: fieldRequired, ...aria }) => (
        <BaseCombobox.InputGroup
          className={cx(styles['group'], aria['aria-invalid'] && styles['invalid'])}
          data-disabled={fieldDisabled ? '' : undefined}
        >
          {props.multiple === true && selected.length > 0 ? (
            <BaseCombobox.Chips className={styles['chips']} aria-label={t('ui.combobox.chips')}>
              {selected.map((option) => (
                <BaseCombobox.Chip
                  key={option.value}
                  className={cx(chipStyles['chip'], chipStyles['removable'], styles['chip'])}
                  aria-description={t('ui.combobox.chipHint')}
                >
                  <span className={chipStyles['label']}>{option.label}</span>
                  <BaseCombobox.ChipRemove
                    aria-label={t('ui.chip.remove', { label: option.label })}
                    render={
                      <Pressable appearance="ghost" data-ui="combobox-chip-remove" className={styles['chip-remove']} />
                    }
                  >
                    <Icon name="close" size="sm" />
                  </BaseCombobox.ChipRemove>
                </BaseCombobox.Chip>
              ))}
            </BaseCombobox.Chips>
          ) : null}
          <BaseCombobox.Input
            {...aria}
            ref={ref}
            id={inputId}
            required={fieldRequired}
            placeholder={selected.length > 0 && props.multiple === true ? undefined : placeholder}
            className={styles['input']}
          />
          <span className={styles['actions']}>
            {props.multiple !== true && selected.length > 0 ? (
              <BaseCombobox.Clear
                aria-label={t('ui.combobox.clear')}
                render={<Pressable appearance="ghost" data-ui="combobox-clear" className={styles['action']} />}
              >
                <Icon name="close" size="sm" />
              </BaseCombobox.Clear>
            ) : null}
            <BaseCombobox.Trigger
              aria-label={t('ui.combobox.toggle')}
              render={<Pressable appearance="ghost" data-ui="combobox-trigger" className={styles['action']} />}
            >
              <Icon name="chevronDown" size="sm" />
            </BaseCombobox.Trigger>
          </span>
        </BaseCombobox.InputGroup>
      )}
    </FieldBase>
  );

  const popup = (
    <BaseCombobox.Portal>
      <BaseCombobox.Positioner sideOffset={popupSideOffset} className={styles['positioner']}>
        <BaseCombobox.Popup
          className={cx(styles['popup'], motion['scale'], motion['exit'])}
          data-ui="combobox-popup"
          aria-busy={loading || undefined}
        >
          <BaseCombobox.Status className={styles['status']}>{status}</BaseCombobox.Status>
          <BaseCombobox.Empty className={styles['empty']}>
            {loading ? null : (emptyLabel ?? t('ui.combobox.empty'))}
          </BaseCombobox.Empty>
          <BaseCombobox.List className={styles['list']}>
            {(option: ComboboxOption) => (
              <BaseCombobox.Item
                key={option.value}
                value={option}
                disabled={option.disabled}
                data-ui="combobox-option"
                data-cue="content"
                className={cx(pressable['pressable'], pressable['item'], styles['option'])}
              >
                <BaseCombobox.ItemIndicator className={styles['indicator']}>
                  <Icon name="check" size="sm" />
                </BaseCombobox.ItemIndicator>
                <span className={styles['option-text']}>
                  <span className={styles['option-label']}>{option.label}</span>
                  {option.detail === undefined ? null : (
                    <span className={styles['option-detail']}>{option.detail}</span>
                  )}
                </span>
              </BaseCombobox.Item>
            )}
          </BaseCombobox.List>
        </BaseCombobox.Popup>
      </BaseCombobox.Positioner>
    </BaseCombobox.Portal>
  );

  const shared = {
    items,
    itemToStringLabel: labelOf,
    isItemEqualToValue: sameOption,
    locale: LOCALE,
    disabled,
    required,
    ...(async ? { filter: null } : {}),
    onInputValueChange: (query: string) => {
      onQueryChange?.(query);
    },
  };

  if (props.multiple === true) {
    const { onChange, closeOnPick = false } = props;
    return (
      <BaseCombobox.Root<ComboboxOption, true>
        {...shared}
        multiple
        value={selected}
        {...(closeOnPick
          ? {
              open,
              onOpenChange: (next: boolean) => {
                setOpen(next);
              },
            }
          : {})}
        onValueChange={(next) => {
          remember(next);
          onChange(next.map((option) => option.value));
          // A pick (not a chip's removal) closes the list: what follows the field is in view again.
          if (closeOnPick && next.length > selected.length) setOpen(false);
        }}
      >
        {field}
        {popup}
      </BaseCombobox.Root>
    );
  }
  const { onChange } = props;
  return (
    <BaseCombobox.Root<ComboboxOption>
      {...shared}
      value={selected[0] ?? null}
      onValueChange={(next) => {
        if (next !== null) remember([next]);
        onChange(next?.value ?? null);
      }}
    >
      {field}
      {popup}
    </BaseCombobox.Root>
  );
}
