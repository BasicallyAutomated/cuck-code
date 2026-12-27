/**
 * Settings › Credentials' dialogs: add one (name, kind, value, rules), edit its rules, replace its value (write-only:
 * the old value is never shown), and its usage log (who used it, with which tool and host; never a value). Each is
 * mounted only while open.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import {
  CREDENTIAL_NAME_PATTERN,
  CREDENTIAL_TYPES,
  type Credential,
  type CredentialType,
  type CredentialUseEntry,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { t } from '../../../../copy/index.ts';
import {
  Button,
  Dialog,
  FormDialog,
  ListRow,
  RowList,
  Select,
  StateView,
  Text,
  TextArea,
  TextField,
  type FormFieldError,
} from '@cuckcode/ui';
import {
  EMPTY_VALUES,
  FIELD_IDS,
  checkRules,
  checkValues,
  rulesStateOf,
  type RulesState,
  type ValueState,
} from './form-state.ts';
import { RulesFields, ValueFields } from './forms.tsx';
import { credentialUsesQuery, useCreateCredential, useReplaceValue, useUpdateRules } from './queries.ts';

const closeWith = (onClose: () => void) => (open: boolean) => {
  if (!open) onClose();
};

export function AddCredentialDialog({ onClose }: { readonly onClose: () => void }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<CredentialType>('api_key');
  const [description, setDescription] = useState('');
  const [values, setValues] = useState<ValueState>(EMPTY_VALUES);
  const [rules, setRules] = useState<RulesState>({ tools: ['http'], hosts: '', trusted: false, fillAnywhere: false });
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const create = useCreateCredential(onClose);
  const submit = (): void => {
    if (create.isPending) return;
    const found: FormFieldError[] = [];
    if (!CREDENTIAL_NAME_PATTERN.test(name))
      found.push({ fieldId: FIELD_IDS.name, message: t('credentials.dialog.nameInvalid') });
    const checkedValues = checkValues(type, values);
    const checkedRules = checkRules(rules, null);
    found.push(...checkedValues.errors, ...checkedRules.errors);
    setErrors(found);
    if (found.length > 0) return;
    create.mutate({
      name,
      type,
      fields: checkedValues.fields,
      rules: checkedRules.rules,
      ...(description.trim() === '' ? {} : { description: description.trim() }),
    });
  };
  const nameError = errors.find((error) => error.fieldId === FIELD_IDS.name)?.message;
  return (
    <FormDialog
      open
      onOpenChange={closeWith(onClose)}
      title={t('credentials.dialog.addTitle')}
      submitLabel={t('credentials.dialog.add')}
      onSubmit={submit}
      errors={errors}
      pending={create.isPending}
    >
      <TextField
        id={FIELD_IDS.name}
        label={t('credentials.dialog.name')}
        description={t('credentials.dialog.nameHelp')}
        value={name}
        onChange={(next) => {
          setName(next.toUpperCase());
        }}
        required
        autoComplete="off"
        {...(nameError === undefined ? {} : { error: nameError })}
      />
      <Select<CredentialType>
        id={FIELD_IDS.type}
        label={t('credentials.dialog.type')}
        value={type}
        onChange={(next) => {
          setType(next);
          setValues(EMPTY_VALUES);
        }}
        options={CREDENTIAL_TYPES.map((value) => ({ value, label: t(`credentials.type.${value}`) }))}
      />
      <ValueFields type={type} state={values} onChange={setValues} errors={errors} />
      <TextArea
        id={FIELD_IDS.description}
        label={t('credentials.dialog.description')}
        value={description}
        onChange={setDescription}
        rows={2}
      />
      <RulesFields state={rules} onChange={setRules} errors={errors} />
    </FormDialog>
  );
}

export function RulesDialog({
  credential,
  onClose,
}: {
  readonly credential: Credential;
  readonly onClose: () => void;
}) {
  const [rules, setRules] = useState<RulesState>(rulesStateOf(credential.rules));
  const [description, setDescription] = useState(credential.description);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const update = useUpdateRules(onClose);
  const submit = (): void => {
    if (update.isPending) return;
    const checked = checkRules(rules, credential.rules.projectIds);
    setErrors(checked.errors);
    const next = description.trim();
    if (checked.errors.length === 0)
      update.mutate({
        id: credential.id,
        rules: checked.rules,
        ...(next === credential.description ? {} : { description: next }),
      });
  };
  return (
    <FormDialog
      open
      onOpenChange={closeWith(onClose)}
      title={t('credentials.dialog.rulesTitle', { name: credential.name })}
      submitLabel={t('credentials.dialog.rulesSave')}
      onSubmit={submit}
      errors={errors}
      pending={update.isPending}
    >
      <TextArea
        id={FIELD_IDS.description}
        label={t('credentials.dialog.description')}
        value={description}
        onChange={setDescription}
        rows={2}
      />
      <RulesFields state={rules} onChange={setRules} errors={errors} />
    </FormDialog>
  );
}

export function ReplaceDialog({
  credential,
  onClose,
}: {
  readonly credential: Credential;
  readonly onClose: () => void;
}) {
  const [values, setValues] = useState<ValueState>(EMPTY_VALUES);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const replace = useReplaceValue(onClose);
  const submit = (): void => {
    if (replace.isPending) return;
    const checked = checkValues(credential.type, values);
    setErrors(checked.errors);
    if (checked.errors.length === 0) replace.mutate({ id: credential.id, fields: checked.fields });
  };
  return (
    <FormDialog
      open
      onOpenChange={closeWith(onClose)}
      title={t('credentials.dialog.replaceTitle', { name: credential.name })}
      description={t('credentials.dialog.replaceHelp')}
      submitLabel={t('credentials.dialog.replaceSave')}
      onSubmit={submit}
      errors={errors}
      pending={replace.isPending}
    >
      <ValueFields type={credential.type} state={values} onChange={setValues} errors={errors} />
    </FormDialog>
  );
}

export function UsageDialog({
  credential,
  onClose,
}: {
  readonly credential: Credential;
  readonly onClose: () => void;
}) {
  const { api } = useServices();
  const query = useQuery(credentialUsesQuery(api, credential.id));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <Dialog
      open
      onOpenChange={closeWith(onClose)}
      title={t('credentials.usage.title', { name: credential.name })}
      size="lg"
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('credentials.usage.close')}
        </Button>
      }
    >
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('credentials.usage.regionLabel')}
        isEmpty={(data) => data.items.length === 0}
        empty={{ icon: 'security', title: t('credentials.usage.empty') }}
        errorTitle={t('credentials.usage.errorTitle')}
      >
        {(data) => (
          <RowList label={t('credentials.usage.regionLabel')}>
            {data.items.map((use) => (
              <UseRow key={use.id} use={use} />
            ))}
          </RowList>
        )}
      </StateView>
    </Dialog>
  );
}

function UseRow({ use }: { readonly use: CredentialUseEntry }) {
  return (
    <ListRow
      title={use.detail}
      titleMono
      meta={[
        { id: 'outcome', label: t(`credentials.usage.outcome.${use.outcome}`) },
        { id: 'tool', label: t(`credentials.tool.${use.tool}`) },
        ...(use.host === null ? [] : [{ id: 'host', label: use.host, mono: true }]),
        { id: 'at', label: '', time: use.at },
      ]}
      trailing={
        <Text size="sm" tone="muted">
          {use.sessionId ?? ''}
        </Text>
      }
    />
  );
}
