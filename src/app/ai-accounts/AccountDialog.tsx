/**
 * Add an account, or replace a key. The key field is write-only: it is a password input, never prefilled, held in
 * component state only until it is sent, and cleared when the dialog closes. Mount it only while open.
 */
import { useState } from 'react';
import type { AiAccount, AiBudgetWindow, AiAccountScope, ModelVendor } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { FormDialog, NumberField, PasswordField, Select, TextField, type FormFieldError } from '@cuckcode/ui';
import { useCreateAccount, useUpdateAccount } from './use-accounts.ts';

const FIELDS = {
  label: 'ai-account-label',
  vendor: 'ai-account-vendor',
  secret: 'ai-account-secret',
  baseUrl: 'ai-account-base-url',
  budget: 'ai-account-budget',
  window: 'ai-account-window',
  scope: 'ai-account-scope',
} as const;
const VENDORS = [
  'anthropic',
  'openai-compatible',
  'fireworks',
  'ollama',
  'local',
  'cloudflare',
  'aimlapi',
] as const satisfies readonly ModelVendor[];
const WINDOWS = ['day', 'week', 'month'] as const satisfies readonly AiBudgetWindow[];

export interface AccountDialogProps {
  /** Which scope a new account belongs to (organisation: the admin panel; person: My AI accounts). */
  readonly scope: AiAccountScope;
  /** Set: replace this account's key instead of adding an account. */
  readonly replacing?: AiAccount;
  readonly onClose: () => void;
}

export function AccountDialog({ scope, replacing, onClose }: AccountDialogProps) {
  const t = useCopy();
  const [label, setLabel] = useState('');
  const [vendor, setVendor] = useState<ModelVendor>('anthropic');
  const [secret, setSecret] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [budget, setBudget] = useState<number | null>(null);
  const [window, setWindow] = useState<AiBudgetWindow>('month');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const create = useCreateAccount();
  const update = useUpdateAccount();
  const pending = create.isPending || update.isPending;
  const needsKey =
    replacing !== undefined ||
    vendor === 'anthropic' ||
    vendor === 'openai-compatible' ||
    vendor === 'fireworks' ||
    vendor === 'cloudflare' ||
    vendor === 'aimlapi';
  // A Cloudflare account keeps its account id where the others keep an API base.
  const cloudflare = vendor === 'cloudflare';

  const finish = (): void => {
    setSecret('');
    onClose();
  };
  const submit = (): void => {
    if (pending) return;
    const found: FormFieldError[] = [];
    if (replacing === undefined && label.trim() === '')
      found.push({ fieldId: FIELDS.label, message: t('aiAccounts.accounts.dialog.labelRequired') });
    if (replacing === undefined && cloudflare && baseUrl.trim() === '')
      found.push({ fieldId: FIELDS.baseUrl, message: t('aiAccounts.accounts.dialog.accountIdRequired') });
    if (needsKey && secret.trim() === '')
      found.push({ fieldId: FIELDS.secret, message: t('aiAccounts.accounts.dialog.secretRequired') });
    setErrors(found);
    if (found.length > 0) return;
    if (replacing !== undefined) {
      update.mutate({ id: replacing.id, patch: { secret: secret.trim() } }, { onSuccess: finish });
      return;
    }
    create.mutate(
      {
        label: label.trim(),
        vendor,
        scope,
        secret: secret.trim(),
        ...(baseUrl.trim() === '' ? {} : { baseUrl: baseUrl.trim() }),
        ...(budget === null ? {} : { budget: { limit: budget, currency: 'USD' as const, window } }),
      },
      { onSuccess: finish },
    );
  };
  const errorOf = (id: string) => errors.find((error) => error.fieldId === id)?.message;
  const labelError = errorOf(FIELDS.label);
  const secretError = errorOf(FIELDS.secret);
  const baseUrlError = errorOf(FIELDS.baseUrl);

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) finish();
      }}
      title={
        replacing === undefined
          ? t('aiAccounts.accounts.dialog.title')
          : t('aiAccounts.accounts.dialog.replaceTitle', { label: replacing.label })
      }
      submitLabel={t('aiAccounts.accounts.dialog.submit')}
      onSubmit={submit}
      errors={errors}
      pending={pending}
      size="lg"
    >
      {replacing === undefined ? (
        <>
          <TextField
            id={FIELDS.label}
            label={t('aiAccounts.accounts.dialog.label')}
            placeholder={t('aiAccounts.accounts.dialog.labelPlaceholder')}
            value={label}
            onChange={setLabel}
            required
            autoComplete="off"
            {...(labelError === undefined ? {} : { error: labelError })}
          />
          <Select<ModelVendor>
            id={FIELDS.vendor}
            label={t('aiAccounts.accounts.dialog.vendor')}
            value={vendor}
            onChange={setVendor}
            options={VENDORS.map((value) => ({ value, label: t(`aiAccounts.accounts.vendors.${value}`) }))}
          />
        </>
      ) : null}
      {needsKey ? (
        <PasswordField
          id={FIELDS.secret}
          autoComplete="new-password"
          label={t('aiAccounts.accounts.dialog.secret')}
          description={t('aiAccounts.accounts.dialog.secretDescription')}
          value={secret}
          onChange={setSecret}
          required
          {...(secretError === undefined ? {} : { error: secretError })}
        />
      ) : null}
      {replacing === undefined ? (
        <>
          {vendor === 'aimlapi' ? null : (
            <TextField
              id={FIELDS.baseUrl}
              label={t(cloudflare ? 'aiAccounts.accounts.dialog.accountId' : 'aiAccounts.accounts.dialog.baseUrl')}
              description={t(
                cloudflare
                  ? 'aiAccounts.accounts.dialog.accountIdDescription'
                  : 'aiAccounts.accounts.dialog.baseUrlDescription',
              )}
              value={baseUrl}
              onChange={setBaseUrl}
              autoComplete="off"
              {...(baseUrlError === undefined ? {} : { error: baseUrlError })}
            />
          )}
          <NumberField
            id={FIELDS.budget}
            label={t('aiAccounts.accounts.dialog.budgetLimit')}
            value={budget}
            onChange={setBudget}
            min={0}
            step={1}
          />
          {budget === null ? null : (
            <Select<AiBudgetWindow>
              id={FIELDS.window}
              label={t('aiAccounts.accounts.dialog.budgetWindow')}
              value={window}
              onChange={setWindow}
              options={WINDOWS.map((value) => ({ value, label: t(`aiAccounts.accounts.windows.${value}`) }))}
            />
          )}
        </>
      ) : null}
    </FormDialog>
  );
}
