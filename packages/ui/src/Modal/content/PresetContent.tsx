/**
 * The content of the modal presets that hold state (a lazy chunk with ../presets.ts):
 *  - terms: the document in a keyboard-scrollable region, then the agreement checkbox; Accept is ready once it is
 *    checked;
 *  - reauth: a password in a Form (the footer's Confirm submits it; empty is a field error), resolving
 *    `{ password }`;
 *  - destructive-typed: a field that must hold the phrase exactly; the danger action is ready once it does.
 */
import { useState, type ReactNode } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CopyText, FormFieldError, ModalContentProps } from '../../types.ts';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { Form } from '../../Form/Form.tsx';
import { PasswordField } from '../../PasswordField/PasswordField.tsx';
import { ScrollArea } from '../../ScrollArea/ScrollArea.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { TextField } from '../../TextField/TextField.tsx';

export interface TermsBodyProps extends ModalContentProps<boolean> {
  readonly document: ReactNode;
  readonly agreeLabel: CopyText;
}

export function TermsBody({ id, setReady, document, agreeLabel }: TermsBodyProps) {
  const [agreed, setAgreed] = useState(false);
  return (
    <Stack gap="4">
      <ScrollArea label={t('ui.modal.termsDocument')} focusable>
        {document}
      </ScrollArea>
      <Checkbox
        id={`${id}-agree`}
        label={agreeLabel}
        checked={agreed}
        onChange={(checked) => {
          setAgreed(checked);
          setReady(checked);
        }}
      />
    </Stack>
  );
}

type Reauth = { readonly password: string } | null;

export function ReauthContent({ id, formId, resolve }: ModalContentProps<Reauth>) {
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const fieldId = `${id}-password`;
  return (
    <Form
      id={formId}
      summaryHeadingLevel={3}
      errors={errors}
      onSubmit={() => {
        const found = password === '' ? [{ fieldId, message: t('ui.reauthDialog.passwordRequired') }] : [];
        setErrors(found);
        if (found.length === 0) resolve({ password });
      }}
    >
      <PasswordField
        id={fieldId}
        label={t('ui.reauthDialog.password')}
        value={password}
        onChange={setPassword}
        {...(errors[0] === undefined ? {} : { error: errors[0].message })}
      />
    </Form>
  );
}

export interface TypedBodyProps extends ModalContentProps<boolean> {
  readonly phrase: string;
  readonly fieldLabel: CopyText;
}

export function TypedBody({ id, setReady, phrase, fieldLabel }: TypedBodyProps) {
  const [typed, setTyped] = useState('');
  const mismatch = typed !== '' && !phrase.startsWith(typed);
  return (
    <TextField
      id={`${id}-phrase`}
      label={fieldLabel}
      value={typed}
      autoComplete="off"
      onChange={(value) => {
        setTyped(value);
        setReady(value === phrase);
      }}
      {...(mismatch ? { error: t('ui.modal.typedMismatch') } : {})}
    />
  );
}
