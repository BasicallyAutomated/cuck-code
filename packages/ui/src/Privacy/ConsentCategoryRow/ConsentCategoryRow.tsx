/**
 * ConsentCategoryRow — one consent category (props and when to use it: ../../types.ts): a SettingRow holding the
 * category's Switch (its description under it), or, for a required category, its name with an "Always on" badge.
 * A locked category's switch is off and disabled, and the reason joins the description.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ConsentCategoryRowProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { SettingRow } from '../../SettingRow/SettingRow.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import styles from './ConsentCategoryRow.module.css';

export function ConsentCategoryRow({ category, granted, onChange }: ConsentCategoryRowProps) {
  const titleId = useId();
  const locked = category.lockedReason !== undefined;
  if (category.required === true) {
    return (
      <div data-ui="consent-category-row" data-category={category.id}>
        <SettingRow description={category.description}>
          <span className={styles['required']}>
            <span id={titleId} className={styles['title']}>
              {category.title}
            </span>
            <Badge tone="neutral">{t('ui.consentCategoryRow.alwaysOn')}</Badge>
          </span>
        </SettingRow>
      </div>
    );
  }
  return (
    <div data-ui="consent-category-row" data-category={category.id}>
      <SettingRow {...(category.lockedReason === undefined ? {} : { description: category.lockedReason })}>
        <Switch
          label={category.title}
          description={category.description}
          checked={locked ? false : granted}
          disabled={locked}
          onChange={onChange}
        />
      </SettingRow>
    </div>
  );
}
