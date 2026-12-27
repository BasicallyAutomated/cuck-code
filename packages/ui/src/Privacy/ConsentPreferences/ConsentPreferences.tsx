/**
 * ConsentPreferences — every consent category and the choices (props and when to use it: ../../types.ts): a named
 * group of ConsentCategoryRows, then a row with the status line and an ActionBar — Reject all and Accept all as the
 * same kind of button, side by side, then Save choices — hairlines between rows, on a raised card when `framed`.
 * A locked category stays off whatever is chosen.
 */
import { t } from '../../adapters/strings.ts';
import type { ConsentPreferencesProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { cx } from '../../lib/cx.ts';
import { SettingRow } from '../../SettingRow/SettingRow.tsx';
import { Text } from '../../Text/Text.tsx';
import { ConsentCategoryRow } from '../ConsentCategoryRow/ConsentCategoryRow.tsx';
import styles from './ConsentPreferences.module.css';

export function ConsentPreferences({
  label,
  categories,
  choices,
  onChoicesChange,
  onSave,
  onAcceptAll,
  onRejectAll,
  saving = false,
  status,
  framed = true,
}: ConsentPreferencesProps) {
  return (
    <div className={cx(styles['consent-preferences'], framed && styles['framed'])} data-ui="consent-preferences">
      <div role="group" aria-label={label} className={styles['categories']}>
        {categories.map((category) => (
          <ConsentCategoryRow
            key={category.id}
            category={category}
            granted={category.required === true || choices[category.id] === true}
            onChange={(granted) => {
              onChoicesChange({ ...choices, [category.id]: granted });
            }}
          />
        ))}
      </div>
      <SettingRow>
        <div className={styles['footer']}>
          {status === undefined ? null : (
            <Text as="p" size="sm" tone="muted">
              {status}
            </Text>
          )}
          <ActionBar
            label={t('ui.consentPreferences.actions')}
            size="md"
            actions={[
              { id: 'reject', label: t('ui.consentPreferences.rejectAll'), onSelect: onRejectAll, disabled: saving },
              { id: 'accept', label: t('ui.consentPreferences.acceptAll'), onSelect: onAcceptAll, disabled: saving },
              {
                id: 'save',
                label: t('ui.consentPreferences.save'),
                variant: 'primary',
                onSelect: onSave,
                loading: saving,
              },
            ]}
          />
        </div>
      </SettingRow>
    </div>
  );
}
