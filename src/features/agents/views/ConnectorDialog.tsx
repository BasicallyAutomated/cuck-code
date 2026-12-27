/**
 * Add a connector: a name, the server's https address and how it signs in. No secret is typed here: OAuth and API-key
 * servers are authorized afterwards on the backend's own page (the connector's sheet offers it).
 */
import { useState } from 'react';
import type { ConnectorAuthMethod, ConnectorDetails, CreateConnectorRequest } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { FormDialog, RadioGroup, TextField, type FormFieldError } from '@cuckcode/ui';
import { useAgentMutation } from '../use-agents.ts';
import { writeConnector } from './connector-actions.ts';

const CREATE_KEY = ['agents', 'connectors', 'create'] as const;
const FIELDS = { name: 'agents-connector-name', url: 'agents-connector-url', auth: 'agents-connector-auth' } as const;

const isHttpsUrl = (value: string): boolean => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

export interface ConnectorDialogProps {
  readonly onClose: () => void;
  readonly onCreated: (connector: ConnectorDetails) => void;
}

export function ConnectorDialog({ onClose, onCreated }: ConnectorDialogProps) {
  const t = useCopy();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [authMethod, setAuthMethod] = useState<ConnectorAuthMethod>('oauth');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const create = useAgentMutation({
    mutationKey: CREATE_KEY,
    run: (client, body: CreateConnectorRequest) => client.createConnector(body),
    failureTitle: 'agents.common.createFailed',
    onSuccess: (connector, _vars, client) => {
      writeConnector(connector, client);
      onCreated(connector);
    },
  });

  const submit = (): void => {
    if (create.isPending) return;
    const found: FormFieldError[] = [];
    if (name.trim() === '') found.push({ fieldId: FIELDS.name, message: t('agents.common.nameRequired') });
    if (!isHttpsUrl(url.trim())) found.push({ fieldId: FIELDS.url, message: t('agents.connectors.dialog.urlInvalid') });
    setErrors(found);
    if (found.length === 0) create.mutate({ name: name.trim(), url: url.trim(), authMethod });
  };

  const errorOf = (id: string) => errors.find((error) => error.fieldId === id)?.message;
  const nameError = errorOf(FIELDS.name);
  const urlError = errorOf(FIELDS.url);

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('agents.connectors.dialog.title')}
      description={t('agents.connectors.dialog.description')}
      submitLabel={t('agents.connectors.dialog.create')}
      onSubmit={submit}
      errors={errors}
      pending={create.isPending}
    >
      <TextField
        id={FIELDS.name}
        label={t('agents.common.nameLabel')}
        value={name}
        onChange={(value) => {
          setName(value);
          if (value.trim() !== '') setErrors((current) => current.filter((error) => error.fieldId !== FIELDS.name));
        }}
        required
        autoComplete="off"
        {...(nameError === undefined ? {} : { error: nameError })}
      />
      <TextField
        id={FIELDS.url}
        type="url"
        label={t('agents.connectors.dialog.urlLabel')}
        description={t('agents.connectors.dialog.urlDescription')}
        value={url}
        onChange={(value) => {
          setUrl(value);
          if (isHttpsUrl(value.trim())) setErrors((current) => current.filter((error) => error.fieldId !== FIELDS.url));
        }}
        required
        autoComplete="off"
        {...(urlError === undefined ? {} : { error: urlError })}
      />
      <RadioGroup<ConnectorAuthMethod>
        id={FIELDS.auth}
        label={t('agents.connectors.dialog.authLabel')}
        value={authMethod}
        onChange={setAuthMethod}
        options={[
          {
            value: 'oauth',
            label: t('agents.connectors.auth.oauth'),
            description: t('agents.connectors.dialog.authOauth'),
          },
          {
            value: 'api_key',
            label: t('agents.connectors.auth.api_key'),
            description: t('agents.connectors.dialog.authApiKey'),
          },
          {
            value: 'none',
            label: t('agents.connectors.auth.none'),
            description: t('agents.connectors.dialog.authNone'),
          },
        ]}
      />
    </FormDialog>
  );
}
