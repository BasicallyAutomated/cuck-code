/**
 * ReauthDialog — a FormDialog ("Confirm it's you"): a SegmentedControl of the offered ways when there are several,
 * then the chosen way's field (a PasswordField, an OtpField that submits once full, or a line about the passkey
 * prompt) and Confirm / Use passkey. An empty field is a field error (the form pattern); `error` (a refused try)
 * shows in a Callout above the fields and is said once. Each opening starts clean on the first way.
 */
import { useEffect, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { FormFieldError, ReauthDialogProps, ReauthMethodValue } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Callout } from '../../Callout/Callout.tsx';
import { FormDialog } from '../../FormDialog/FormDialog.tsx';
import { OtpField } from '../../OtpField/OtpField.tsx';
import { PasswordField } from '../../PasswordField/PasswordField.tsx';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Text } from '../../Text/Text.tsx';

const FIELDS = { password: 'reauth-password', code: 'reauth-code' } as const;
const CODE_LENGTH = 6;

export function ReauthDialog({
  open,
  onOpenChange,
  methods,
  description,
  onPassword,
  onCode,
  onPasskey,
  pending = false,
  error,
}: ReauthDialogProps) {
  const first = methods[0] ?? 'password';
  const [method, setMethod] = useState<ReauthMethodValue>(first);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [wasOpen, setWasOpen] = useState(open);
  const announce = useAnnounce();
  // A new opening starts clean, on the first way (state adjusted during render, not in an effect).
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setMethod(first);
      setPassword('');
      setCode('');
      setErrors([]);
    }
  }
  useEffect(() => {
    if (error !== undefined) announce(error, 'assertive');
  }, [announce, error]);

  const submit = (value: string = code): void => {
    if (pending) return;
    if (method === 'password') {
      const next =
        password === '' ? [{ fieldId: FIELDS.password, message: t('ui.reauthDialog.passwordRequired') }] : [];
      setErrors(next);
      if (next.length === 0) onPassword(password);
    } else if (method === 'totp') {
      const next =
        value.length < CODE_LENGTH ? [{ fieldId: FIELDS.code, message: t('ui.reauthDialog.codeIncomplete') }] : [];
      setErrors(next);
      if (next.length === 0) onCode(value);
    } else {
      setErrors([]);
      onPasskey();
    }
  };
  const errorFor = (fieldId: string) => {
    const message = errors.find((candidate) => candidate.fieldId === fieldId)?.message;
    return message === undefined ? {} : { error: message };
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('ui.reauthDialog.title')}
      description={description ?? t('ui.reauthDialog.description')}
      submitLabel={method === 'passkey' ? t('ui.reauthDialog.usePasskey') : t('ui.reauthDialog.confirm')}
      onSubmit={() => {
        submit();
      }}
      errors={errors}
      pending={pending}
      size="sm"
    >
      <Stack gap="4">
        {error === undefined ? null : (
          <Callout tone="danger" title={t('ui.reauthDialog.failedTitle')}>
            {error}
          </Callout>
        )}
        {methods.length > 1 ? (
          <SegmentedControl
            label={t('ui.reauthDialog.method')}
            value={method}
            options={methods.map((value) => ({ value, label: t(`ui.reauthDialog.methods.${value}`) }))}
            onChange={(value) => {
              setMethod(value);
              setErrors([]);
            }}
          />
        ) : null}
        {method === 'password' ? (
          <PasswordField
            id={FIELDS.password}
            label={t('ui.reauthDialog.password')}
            autoComplete="current-password"
            required
            value={password}
            {...errorFor(FIELDS.password)}
            onChange={(value) => {
              setPassword(value);
              setErrors([]);
            }}
          />
        ) : method === 'totp' ? (
          <OtpField
            id={FIELDS.code}
            label={t('ui.reauthDialog.code')}
            length={CODE_LENGTH}
            required
            value={code}
            {...errorFor(FIELDS.code)}
            onChange={(value) => {
              setCode(value);
              setErrors([]);
            }}
            onComplete={(value) => {
              submit(value);
            }}
          />
        ) : (
          <Text as="p" size="sm" tone="muted">
            {t('ui.reauthDialog.passkey')}
          </Text>
        )}
      </Stack>
    </FormDialog>
  );
}
