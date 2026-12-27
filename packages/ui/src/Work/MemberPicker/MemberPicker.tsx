/**
 * MemberPicker — the people to add (an async Combobox, `multiple`), the role they get and Add, validated on submit
 * with the form pattern (MemberPickerProps). Mount it per use (a dialog's content): it starts empty. A pick closes the
 * people's list (`closeOnPick`): open, it covers the role and Add under it, on a phone all of them (the walk of
 * accounts phase 3); the field opens it again for the next person. With at most one role there is no role field: the
 * people and Add only (accounts phase 5: assigning a machine to people).
 */
import { useId, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ComboboxOption, FormFieldError, MemberPickerProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Combobox } from '../../Combobox/Combobox.tsx';
import { Form } from '../../Form/Form.tsx';
import { Select } from '../../Select/Select.tsx';
import styles from './MemberPicker.module.css';

export function MemberPicker({
  label,
  people,
  onQueryChange,
  loading = false,
  roles,
  defaultRoleId,
  onSubmit,
  pending = false,
  error = null,
  submitLabel,
  ref,
}: MemberPickerProps) {
  const id = useId();
  const peopleId = `${id}-people`;
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [roleId, setRoleId] = useState(defaultRoleId);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const options: readonly ComboboxOption[] = people.map((person) => ({
    value: person.id,
    label: person.name,
    ...(person.detail === undefined ? {} : { detail: person.detail }),
  }));
  const fieldError = errors[0]?.message;

  return (
    <Form
      onSubmit={() => {
        const next: FormFieldError[] =
          chosen.length === 0 ? [{ fieldId: peopleId, message: t('ui.work.memberPicker.missing') }] : [];
        setErrors(next);
        if (next.length > 0 || pending) return;
        onSubmit({ ids: chosen, roleId });
      }}
      errors={errors}
    >
      <div className={styles['member-picker']} data-ui="member-picker">
        <div className={styles['people']}>
          <Combobox
            multiple
            closeOnPick
            id={peopleId}
            label={label}
            placeholder={t('ui.work.memberPicker.placeholder')}
            emptyLabel={t('ui.work.memberPicker.empty')}
            loadingLabel={t('ui.work.memberPicker.loading')}
            options={options}
            onQueryChange={onQueryChange}
            loading={loading}
            value={chosen}
            onChange={(next) => {
              setChosen(next);
              if (errors.length > 0) setErrors([]);
            }}
            {...(fieldError === undefined ? {} : { error: fieldError })}
            {...(ref === undefined ? {} : { ref })}
          />
        </div>
        {roles.length > 1 ? (
          <div className={styles['role']}>
            <Select label={t('ui.work.memberPicker.role')} value={roleId} options={roles} onChange={setRoleId} />
          </div>
        ) : null}
        <div className={styles['submit']}>
          <Button type="submit" variant="primary" icon="plus" loading={pending}>
            {submitLabel ?? t('ui.work.memberPicker.submit')}
          </Button>
        </div>
      </div>
      {error === null ? null : <Callout tone="danger">{error}</Callout>}
    </Form>
  );
}
