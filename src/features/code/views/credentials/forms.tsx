/**
 * The credential form's parts, shared by the add, rules and replace dialogs: a type's VALUE fields (write-only, typed
 * once: secret fields are password fields), an environment set's `NAME=value` lines, and the RULES (which tools, which
 * HTTP hosts, whether its first use asks). Its state and checks are ./form-state.ts.
 */
import {
  CREDENTIAL_TOOLS,
  CREDENTIAL_TYPE_FIELDS,
  type CredentialTool,
  type CredentialType,
} from '../../../../api/contract/index.ts';
import { t, type CopyText } from '../../../../copy/index.ts';
import { CheckboxGroup, PasswordField, Switch, TextArea, TextField, type FormFieldError } from '@cuckcode/ui';
import { FIELD_IDS, type RulesState, type ValueState } from './form-state.ts';

const errorOf = (errors: readonly FormFieldError[], id: string): { readonly error?: CopyText } => {
  const message = errors.find((error) => error.fieldId === id)?.message;
  return message === undefined ? {} : { error: message };
};

export function ValueFields({
  type,
  state,
  onChange,
  errors,
}: {
  readonly type: CredentialType;
  readonly state: ValueState;
  readonly onChange: (next: ValueState) => void;
  readonly errors: readonly FormFieldError[];
}) {
  if (type === 'env_set') {
    return (
      <TextArea
        id={FIELD_IDS.envSet}
        label={t('credentials.dialog.envSet')}
        description={t('credentials.dialog.envSetHelp')}
        value={state.envSet}
        onChange={(envSet) => {
          onChange({ ...state, envSet });
        }}
        rows={4}
        mono
        {...errorOf(errors, FIELD_IDS.envSet)}
      />
    );
  }
  return (
    <>
      {CREDENTIAL_TYPE_FIELDS[type].map((spec) => {
        const common = {
          id: FIELD_IDS.field(spec.key),
          label: t(`credentials.field.${spec.key as 'value'}`),
          value: state.fields[spec.key] ?? '',
          onChange: (value: string) => {
            onChange({ ...state, fields: { ...state.fields, [spec.key]: value } });
          },
          ...(spec.required ? { required: true } : {}),
          ...errorOf(errors, FIELD_IDS.field(spec.key)),
        };
        if (spec.key === 'privateKey') return <TextArea key={spec.key} {...common} rows={4} mono />;
        return spec.secret ? (
          <PasswordField key={spec.key} {...common} autoComplete="new-password" />
        ) : (
          <TextField key={spec.key} {...common} autoComplete="off" />
        );
      })}
    </>
  );
}

export function RulesFields({
  state,
  onChange,
  errors,
}: {
  readonly state: RulesState;
  readonly onChange: (next: RulesState) => void;
  readonly errors: readonly FormFieldError[];
}) {
  return (
    <>
      <CheckboxGroup<CredentialTool>
        id={FIELD_IDS.tools}
        label={t('credentials.dialog.tools')}
        description={t('credentials.settings.execNote')}
        value={state.tools}
        onChange={(tools) => {
          onChange({ ...state, tools });
        }}
        groups={[
          { id: 'tools', options: CREDENTIAL_TOOLS.map((value) => ({ value, label: t(`credentials.tool.${value}`) })) },
        ]}
      />
      <TextArea
        id={FIELD_IDS.hosts}
        label={t('credentials.dialog.hosts')}
        description={t('credentials.dialog.hostsHelp')}
        value={state.hosts}
        onChange={(hosts) => {
          onChange({ ...state, hosts });
        }}
        rows={2}
        mono
        {...errorOf(errors, FIELD_IDS.hosts)}
      />
      <Switch
        id={FIELD_IDS.fillAnywhere}
        label={t('credentials.dialog.fillAnywhere')}
        description={t('credentials.dialog.fillAnywhereHelp')}
        checked={state.fillAnywhere}
        onChange={(fillAnywhere) => {
          onChange({ ...state, fillAnywhere });
        }}
      />
      <Switch
        id={FIELD_IDS.trusted}
        label={t('credentials.dialog.trusted')}
        description={t('credentials.dialog.trustedHelp')}
        checked={state.trusted}
        onChange={(trusted) => {
          onChange({ ...state, trusted });
        }}
      />
    </>
  );
}
