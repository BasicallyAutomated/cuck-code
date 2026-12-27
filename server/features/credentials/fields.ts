/**
 * What each credential type holds and how it is delivered (pure: no store, no network; unit-tested in
 * ./substitution.test.ts):
 *
 *   type      fields                               a command's environment                 http placeholders
 *   api_key   value                                NAME                                    {{cred:NAME}}, .value
 *   secret    value                                NAME                                    {{cred:NAME}}, .value
 *   login     password, username, totp (seed)      NAME_PASSWORD, NAME_USERNAME, NAME_TOTP  {{cred:NAME}} (password),
 *                                                  (the current code, never the seed)      .password .username .totp
 *   ssh_key   privateKey, passphrase               NAME (the key), NAME_PASSPHRASE          {{cred:NAME}}, .privateKey …
 *   env_set   <VAR>: value, any number             each VAR as given                       {{cred:NAME.VAR}}
 *
 * `substitute` fills placeholders in a text; `scrubRegistry` registers every secret field (every encoding, and each
 * line of a multi-line key) so output never carries one.
 */
import {
  CREDENTIAL_ENV_NAME_PATTERN,
  CREDENTIAL_TYPE_FIELDS,
  MIN_CREDENTIAL_SECRET_LENGTH,
  type CredentialFieldSpec,
  type CredentialFieldView,
  type CredentialType,
} from '../../../src/api/contract/index.ts';
import { totp } from '../../../src/lib/totp.ts';
import { SecretRegistry, secretMarker } from '../../core/secrets/index.ts';

/** A credential's values in memory (opened for one call). */
export type FieldValues = Readonly<Record<string, string>>;

const isKeyList = (values: FieldValues | readonly string[]): values is readonly string[] => Array.isArray(values);

/** The field specs of a credential (an env_set's are its variable names, all secret). */
export function specsOf(type: CredentialType, values: FieldValues | readonly string[]): readonly CredentialFieldSpec[] {
  if (type !== 'env_set') return CREDENTIAL_TYPE_FIELDS[type];
  const keys: readonly string[] = isKeyList(values) ? values : Object.keys(values);
  return keys.map((key) => ({ key, secret: true, required: true }));
}

/** The field a bare `{{cred:NAME}}` stands for (an env_set has none: its fields must be named). */
export const mainField = (type: CredentialType): string | null =>
  type === 'env_set' ? null : (CREDENTIAL_TYPE_FIELDS[type][0]?.key ?? null);

/** The environment variable a field is delivered as. */
export function envNameOf(type: CredentialType, name: string, field: string): string {
  if (type === 'env_set') return field;
  if (type === 'api_key' || type === 'secret') return name;
  if (type === 'ssh_key') return field === 'privateKey' ? name : `${name}_PASSPHRASE`;
  return `${name}_${field.toUpperCase()}`;
}

/** Every variable a command run with the credential receives (its present fields). */
export function envNamesOf(type: CredentialType, name: string, present: readonly string[]): readonly string[] {
  return present.map((field) => envNameOf(type, name, field));
}

export function placeholdersOf(type: CredentialType, name: string, present: readonly string[]): readonly string[] {
  return [
    ...(mainField(type) === null ? [] : [`{{cred:${name}}}`]),
    ...present.map((field) => `{{cred:${name}.${field}}}`),
  ];
}

/** Checks a create's or replace's values against the type: what is missing, short or unknown. Null: fine. */
export function valuesProblem(type: CredentialType, values: FieldValues): string | null {
  const entries = Object.entries(values);
  if (type === 'env_set') {
    if (entries.length === 0) return 'An environment set needs at least one variable.';
    if (entries.length > 50) return 'An environment set holds at most 50 variables.';
    for (const [key, value] of entries) {
      if (!CREDENTIAL_ENV_NAME_PATTERN.test(key)) return `${key} is not an environment variable name.`;
      if (value.length < MIN_CREDENTIAL_SECRET_LENGTH)
        return `${key} is shorter than ${String(MIN_CREDENTIAL_SECRET_LENGTH)} characters.`;
    }
    return null;
  }
  const specs = CREDENTIAL_TYPE_FIELDS[type];
  for (const [key] of entries) {
    if (!specs.some((spec) => spec.key === key)) return `A ${type} credential has no field ${key}.`;
  }
  for (const spec of specs) {
    const value = values[spec.key] ?? '';
    if (value === '' && spec.required) return `${spec.key} is required.`;
    if (value.includes('\0')) return 'That value cannot be stored.';
    if (value !== '' && spec.secret && value.length < MIN_CREDENTIAL_SECRET_LENGTH)
      return `${spec.key} is shorter than ${String(MIN_CREDENTIAL_SECRET_LENGTH)} characters (it could not be kept out of output).`;
  }
  if (type === 'login' && (values['totp'] ?? '') !== '' && !/^[A-Z2-7\s=]+$/i.test(values['totp'] ?? ''))
    return 'The authenticator seed is not base32.';
  return null;
}

/** What a read shows of each field: never a secret, a long secret's last four characters, a username in full. */
export function fieldViews(type: CredentialType, values: FieldValues): readonly CredentialFieldView[] {
  return specsOf(type, values).map((spec) => {
    const value = values[spec.key] ?? '';
    return {
      key: spec.key,
      secret: spec.secret,
      present: value !== '',
      shown: value === '' ? null : spec.secret ? (value.length >= 12 ? value.slice(-4) : null) : value,
    };
  });
}

/** The values a delivery hands over: a login's TOTP seed becomes its current code. */
export async function deliveredValues(type: CredentialType, values: FieldValues, nowMs: number): Promise<FieldValues> {
  if (type !== 'login' || (values['totp'] ?? '') === '') return values;
  return { ...values, totp: await totp(values['totp'] ?? '', nowMs) };
}

/**
 * Registers every secret of `values` under the credential's marker (`[secret:NAME]`): each in every encoding, and each
 * line of a multi-line value (a private key printed with other line breaks is still caught).
 */
export function registerValues(
  registry: SecretRegistry,
  type: CredentialType,
  name: string,
  values: FieldValues,
): void {
  const marker = secretMarker(name);
  for (const spec of specsOf(type, values)) {
    const value = values[spec.key] ?? '';
    if (!spec.secret || value === '') continue;
    registry.add(value, marker);
    if (value.includes('\n')) {
      for (const line of value.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.length >= 16 && !trimmed.startsWith('-----')) registry.add(trimmed, marker);
      }
    }
  }
}

export const newRegistry = (): SecretRegistry => new SecretRegistry();

/** A placeholder found in a text. */
export interface PlaceholderUse {
  readonly name: string;
  /** The field named, or null for the main value. */
  readonly field: string | null;
}

const PLACEHOLDER = /\{\{cred:([A-Z][A-Z0-9_]{1,63})(?:\.([A-Za-z_][A-Za-z0-9_]{0,127}))?\}\}/g;

/** Every placeholder in `texts`, each once. */
export function placeholdersIn(texts: readonly string[]): readonly PlaceholderUse[] {
  const seen = new Map<string, PlaceholderUse>();
  for (const text of texts) {
    for (const match of text.matchAll(PLACEHOLDER)) {
      const name = match[1] ?? '';
      const field = match[2] ?? null;
      seen.set(`${name}.${field ?? ''}`, { name, field });
    }
  }
  return [...seen.values()];
}

/**
 * Fills every placeholder of `text` from `open` (a credential's delivered values by name). A placeholder whose
 * credential or field is unknown throws (the request is refused, never sent with the placeholder in it).
 */
export function substitute(
  text: string,
  open: ReadonlyMap<string, { readonly type: CredentialType; readonly values: FieldValues }>,
): string {
  return text.replace(PLACEHOLDER, (_whole, name: string, field: string | undefined) => {
    const credential = open.get(name);
    if (credential === undefined)
      throw new PlaceholderError(`{{cred:${name}}} is not a credential this request may use`);
    const key = field ?? mainField(credential.type);
    if (key === null) throw new PlaceholderError(`{{cred:${name}}} needs a field: {{cred:${name}.<VARIABLE>}}`);
    const value = credential.values[key];
    if (value === undefined || value === '') throw new PlaceholderError(`${name} has no ${key}`);
    return value;
  });
}

export class PlaceholderError extends Error {}

/** The environment a command receives from the opened credentials (names checked again: no `CC_`). */
export function execEnv(
  open: ReadonlyMap<string, { readonly type: CredentialType; readonly values: FieldValues }>,
): Readonly<Record<string, string>> {
  const env: Record<string, string> = {};
  for (const [name, credential] of open) {
    for (const [field, value] of Object.entries(credential.values)) {
      if (value === '') continue;
      const variable = envNameOf(credential.type, name, field);
      if (!CREDENTIAL_ENV_NAME_PATTERN.test(variable)) continue;
      env[variable] = value;
    }
  }
  return env;
}
