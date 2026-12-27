/**
 * What the accounts forms check before sending (the engine checks it all again): a name, an email, and a new password
 * of 8 to 200 characters typed twice (the engine's bounds: src/api/worker/http/directory.ts, like onboarding's). Each
 * check answers the form pattern's errors (`FormFieldError`, in field order).
 */
import { t } from '../../copy/index.ts';
import type { FormFieldError } from '@cuckcode/ui';

const MIN_LENGTH = 8;
const MAX_LENGTH = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function nameErrors(fieldId: string, name: string): FormFieldError[] {
  return name.trim() === '' ? [{ fieldId, message: t('accounts.errors.nameMissing') }] : [];
}

export function emailErrors(fieldId: string, email: string): FormFieldError[] {
  return EMAIL.test(email.trim()) ? [] : [{ fieldId, message: t('accounts.errors.emailInvalid') }];
}

/** The new password's length, then (only when that is right) that the second one matches it. */
export function newPasswordErrors(
  ids: { readonly password: string; readonly confirm: string },
  password: string,
  confirm: string,
): FormFieldError[] {
  if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
    return [{ fieldId: ids.password, message: t('accounts.errors.passwordLength') }];
  }
  return password === confirm ? [] : [{ fieldId: ids.confirm, message: t('accounts.errors.mismatch') }];
}

/** The `error` prop of the field `id` (absent when it has none). */
export function fieldError(
  errors: readonly FormFieldError[],
  id: string,
): { readonly error?: FormFieldError['message'] } {
  const error = errors.find((each) => each.fieldId === id)?.message;
  return error === undefined ? {} : { error };
}
