/**
 * The credential form's state and checks (./forms.tsx draws it): the field ids, a type's values, an environment set's
 * `NAME=value` lines and the rules. Validation mirrors the server's (server/features/credentials/fields.ts); the server
 * decides.
 */
import {
  CREDENTIAL_ENV_NAME_PATTERN,
  CREDENTIAL_HOST_PATTERN,
  CREDENTIAL_TYPE_FIELDS,
  MIN_CREDENTIAL_SECRET_LENGTH,
  type CredentialRules,
  type CredentialTool,
  type CredentialType,
} from '../../../../api/contract/index.ts';
import { t } from '../../../../copy/index.ts';
import type { FormFieldError } from '@cuckcode/ui';

export const FIELD_IDS = {
  name: 'credential-name',
  type: 'credential-type',
  description: 'credential-description',
  envSet: 'credential-env-set',
  tools: 'credential-tools',
  hosts: 'credential-hosts',
  trusted: 'credential-trusted',
  fillAnywhere: 'credential-fill-anywhere',
  field: (key: string) => `credential-field-${key}`,
} as const;

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

/** `NAME=value` lines as fields, or null when a line is not one. */
export function parseEnvSet(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of lines(text)) {
    const at = line.indexOf('=');
    const name = line.slice(0, Math.max(0, at)).trim();
    const value = line.slice(at + 1);
    if (at <= 0 || !CREDENTIAL_ENV_NAME_PATTERN.test(name) || value.length < MIN_CREDENTIAL_SECRET_LENGTH) return null;
    out[name] = value;
  }
  return Object.keys(out).length === 0 ? null : out;
}

/** The value form's state: each field's text, and an env set's lines. */
export interface ValueState {
  readonly fields: Readonly<Record<string, string>>;
  readonly envSet: string;
}
export const EMPTY_VALUES: ValueState = { fields: {}, envSet: '' };

/** The values to send, and the problems found (by field id). */
export function checkValues(
  type: CredentialType,
  state: ValueState,
): {
  readonly fields: Record<string, string>;
  readonly errors: FormFieldError[];
} {
  if (type === 'env_set') {
    const parsed = parseEnvSet(state.envSet);
    return parsed === null
      ? { fields: {}, errors: [{ fieldId: FIELD_IDS.envSet, message: t('credentials.dialog.envSetInvalid') }] }
      : { fields: parsed, errors: [] };
  }
  const fields: Record<string, string> = {};
  const errors: FormFieldError[] = [];
  for (const spec of CREDENTIAL_TYPE_FIELDS[type]) {
    const value = state.fields[spec.key] ?? '';
    if (value === '') {
      if (spec.required)
        errors.push({ fieldId: FIELD_IDS.field(spec.key), message: t('credentials.dialog.valueRequired') });
      continue;
    }
    if (spec.secret && value.length < MIN_CREDENTIAL_SECRET_LENGTH)
      errors.push({ fieldId: FIELD_IDS.field(spec.key), message: t('credentials.dialog.valueShort') });
    fields[spec.key] = value;
  }
  return { fields, errors };
}

/** The rules form's state. */
export interface RulesState {
  readonly tools: readonly CredentialTool[];
  readonly hosts: string;
  readonly trusted: boolean;
  readonly fillAnywhere: boolean;
}

export const rulesStateOf = (rules: CredentialRules): RulesState => ({
  tools: rules.tools,
  hosts: rules.hosts.join('\n'),
  trusted: rules.trusted,
  fillAnywhere: rules.fillAnywhere,
});

/** The rules to send (projects are kept as they were), and the problems found. */
export function checkRules(
  state: RulesState,
  projectIds: CredentialRules['projectIds'],
): {
  readonly rules: CredentialRules;
  readonly errors: FormFieldError[];
} {
  const hosts = lines(state.hosts).map((host) => host.toLowerCase());
  const errors: FormFieldError[] = [];
  if (hosts.some((host) => !CREDENTIAL_HOST_PATTERN.test(host)))
    errors.push({ fieldId: FIELD_IDS.hosts, message: t('credentials.dialog.hostsInvalid') });
  else if (state.tools.includes('http') && hosts.length === 0)
    errors.push({ fieldId: FIELD_IDS.hosts, message: t('credentials.dialog.hostsRequired') });
  return {
    rules: { projectIds, tools: state.tools, hosts, trusted: state.trusted, fillAnywhere: state.fillAnywhere },
    errors,
  };
}
