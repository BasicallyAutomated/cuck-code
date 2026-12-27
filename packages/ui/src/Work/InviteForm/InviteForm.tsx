/**
 * InviteForm — addresses as chips, the role they get, Send invitations; validated on submit with the form pattern
 * (InviteFormProps). The addresses clear after a send the caller reports with `result`.
 */
import { useId, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { FormFieldError, InviteFormProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Form } from '../../Form/Form.tsx';
import { Select } from '../../Select/Select.tsx';
import { TagInput } from '../../TagInput/TagInput.tsx';
import { Text } from '../../Text/Text.tsx';
import styles from './InviteForm.module.css';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function InviteForm({
  roles,
  defaultRoleId,
  onSubmit,
  pending = false,
  max = 50,
  error = null,
  result = null,
}: InviteFormProps) {
  const id = useId();
  const emailsId = `${id}-emails`;
  const [emails, setEmails] = useState<readonly string[]>([]);
  const [roleId, setRoleId] = useState(defaultRoleId);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [sent, setSent] = useState<readonly string[] | null>(null);
  // A send the caller confirmed: the chips clear (once per result).
  if (result !== null && sent !== null && emails === sent) {
    setEmails([]);
    setSent(null);
  }
  const fieldError = errors[0]?.message;

  return (
    <Form
      onSubmit={() => {
        const cleaned = emails.map((email) => email.trim()).filter((email) => email !== '');
        const bad = cleaned.filter((email) => !EMAIL.test(email));
        const next: FormFieldError[] =
          cleaned.length === 0
            ? [{ fieldId: emailsId, message: t('ui.work.invite.missing') }]
            : bad.length > 0
              ? [{ fieldId: emailsId, message: t('ui.work.invite.invalid', { emails: bad.join(', ') }) }]
              : [];
        setErrors(next);
        if (next.length > 0) return;
        setSent(emails);
        onSubmit({ emails: cleaned, roleId });
      }}
      errors={errors}
    >
      <div className={styles['invite-form']} data-ui="invite-form">
        <div className={styles['emails']}>
          <TagInput
            id={emailsId}
            label={t('ui.work.invite.emails')}
            description={t('ui.work.invite.emailsHint')}
            value={emails}
            max={max}
            onChange={(next) => {
              setEmails(next);
              if (errors.length > 0) setErrors([]);
            }}
            {...(fieldError === undefined ? {} : { error: fieldError })}
          />
        </div>
        <div className={styles['role']}>
          <Select label={t('ui.work.invite.role')} value={roleId} options={roles} onChange={setRoleId} />
        </div>
        <div className={styles['submit']}>
          <Button type="submit" variant="primary" icon="invite" loading={pending}>
            {t('ui.work.invite.submit')}
          </Button>
        </div>
      </div>
      {error === null ? null : <Callout tone="danger">{error}</Callout>}
      {result === null ? null : (
        <Text size="sm" tone="success" as="p">
          {result}
        </Text>
      )}
    </Form>
  );
}
