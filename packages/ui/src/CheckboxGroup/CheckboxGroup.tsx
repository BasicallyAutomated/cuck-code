/**
 * CheckboxGroup — several choices as one group (the props' JSDoc in ../types.ts says when to use it): its label
 * names the group, its description and error describe it; each titled group has a sub-heading and, with
 * `groupToggle`, a "Select all" / "Clear" button; each choice is a Checkbox with its own description and an optional
 * badge or monospace label.
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { CheckboxGroupProps } from '../types.ts';
import { Badge } from '../Badge/Badge.tsx';
import { Button } from '../Button/Button.tsx';
import { Checkbox } from '../Checkbox/Checkbox.tsx';
import { Icon } from '../Icon/Icon.tsx';
import styles from './CheckboxGroup.module.css';

export function CheckboxGroup<V extends string>({
  label,
  description,
  groups,
  value,
  onChange,
  error,
  required,
  disabled,
  groupToggle,
  columns = 1,
  id,
}: CheckboxGroupProps<V>) {
  const base = useId();
  const descriptionId = `${base}-description`;
  const errorId = `${base}-error`;
  const labelId = `${base}-label`;
  const describedBy = [description === undefined ? null : descriptionId, error === undefined ? null : errorId]
    .filter((part) => part !== null)
    .join(' ');
  const chosen = new Set<V>(value);
  const set = (next: ReadonlySet<V>): void => {
    // Keep the groups' order, whatever order the choices were made in.
    onChange(groups.flatMap((group) => group.options.map((option) => option.value)).filter((item) => next.has(item)));
  };

  return (
    <div
      className={styles['checkbox-group']}
      data-ui="checkbox-group"
      data-columns={columns}
      id={id}
      role="group"
      aria-labelledby={labelId}
      // An ErrorSummary moves focus here.
      tabIndex={-1}
      {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
    >
      <span id={labelId} className={styles['legend']}>
        {label}
        {required === true ? <span className={styles['required']}>{t('ui.checkboxGroup.required')}</span> : null}
      </span>
      {description === undefined ? null : (
        <p id={descriptionId} className={styles['description']}>
          {description}
        </p>
      )}
      {error === undefined ? null : (
        <p id={errorId} className={styles['error']}>
          <Icon name="error" size="sm" />
          {error}
        </p>
      )}
      {groups.map((group) => {
        const values = group.options.filter((option) => option.disabled !== true).map((option) => option.value);
        const all = values.length > 0 && values.every((item) => chosen.has(item));
        const titleId = `${base}-${group.id}`;
        return (
          <div
            key={group.id}
            className={styles['group']}
            role="group"
            {...(group.title === undefined ? {} : { 'aria-labelledby': titleId })}
          >
            {group.title === undefined ? null : (
              <div className={styles['group-head']}>
                <span id={titleId} className={styles['group-title']}>
                  {group.title}
                </span>
                {groupToggle === true && values.length > 1 ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={disabled === true}
                    onClick={() => {
                      const next = new Set(chosen);
                      for (const item of values) {
                        if (all) next.delete(item);
                        else next.add(item);
                      }
                      set(next);
                    }}
                  >
                    {all
                      ? t('ui.checkboxGroup.clearGroup', { group: group.title })
                      : t('ui.checkboxGroup.selectGroup', { group: group.title })}
                  </Button>
                ) : null}
              </div>
            )}
            <ul className={styles['options']}>
              {group.options.map((option) => (
                <li key={option.value} className={styles['option']} data-mono={option.mono === true ? '' : undefined}>
                  <Checkbox
                    id={`${base}-${group.id}-${option.value}`}
                    label={option.label}
                    {...(option.description === undefined ? {} : { description: option.description })}
                    checked={chosen.has(option.value)}
                    disabled={disabled === true || option.disabled === true}
                    onChange={(checked) => {
                      const next = new Set(chosen);
                      if (checked) next.add(option.value);
                      else next.delete(option.value);
                      set(next);
                    }}
                  />
                  {option.badge === undefined ? null : (
                    <span className={styles['badge']}>
                      <Badge tone={option.badge.tone ?? 'neutral'}>{option.badge.label}</Badge>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
