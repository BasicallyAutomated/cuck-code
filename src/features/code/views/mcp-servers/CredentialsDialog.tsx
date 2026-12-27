/**
 * An MCP server's secrets and sign-in settings (D9, D10), from its Settings card. Secret VALUES are write-only: the
 * list says "Set" or "Not set" by name, a new value is typed once and never comes back. A stdio server maps
 * environment variables to secrets (`VARIABLE=SECRET`), an HTTP server fills header templates
 * (`Header: Bearer {{secret:NAME}}`) and may name a hand-registered OAuth client. Mount it only while open.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import {
  MCP_ENV_NAME_PATTERN,
  MCP_HEADER_NAME_PATTERN,
  MCP_SECRET_NAME_PATTERN,
  type McpEnvMapping,
  type McpHeaderTemplate,
  type McpServerCredentials,
  type McpServerEntry,
  type UpdateMcpServerCredentialsRequest,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { t, type CopyText } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  FormDialog,
  Heading,
  ListRow,
  PasswordField,
  RowList,
  Stack,
  StateView,
  Text,
  TextArea,
  TextField,
  useConfirm,
  type FormFieldError,
} from '@cuckcode/ui';
import { credentialsQuery, useDeleteSecret, useSetSecret, useUpdateCredentials } from './queries.ts';

const FIELDS = {
  secretName: 'mcp-secret-name',
  secretValue: 'mcp-secret-value',
  env: 'mcp-credentials-env',
  headers: 'mcp-credentials-headers',
  clientId: 'mcp-oauth-client-id',
  clientSecret: 'mcp-oauth-client-secret',
  scopes: 'mcp-oauth-scopes',
} as const;

/** The header template syntax, shown verbatim in the help (machine text, not copy). */
const EXAMPLE_HEADER: McpHeaderTemplate = { name: 'X-Api-Key', template: '{{secret:API_KEY}}' };
const TEMPLATE_SYNTAX = {
  placeholder: '{{secret:NAME}}',
  example: `${EXAMPLE_HEADER.name}: ${EXAMPLE_HEADER.template}`,
} as const;

const nonEmptyLines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

/** `VARIABLE=SECRET` lines, or null when one is not that shape. */
function parseEnv(text: string): McpEnvMapping[] | null {
  const out: McpEnvMapping[] = [];
  for (const line of nonEmptyLines(text)) {
    const [name = '', secret = ''] = line.split('=').map((part) => part.trim());
    if (!MCP_ENV_NAME_PATTERN.test(name) || !MCP_SECRET_NAME_PATTERN.test(secret)) return null;
    out.push({ name, secret });
  }
  return out;
}

/** `Header: template` lines, or null when one is not that shape. */
function parseHeaders(text: string): McpHeaderTemplate[] | null {
  const out: McpHeaderTemplate[] = [];
  for (const line of nonEmptyLines(text)) {
    const at = line.indexOf(':');
    const name = line.slice(0, Math.max(0, at)).trim();
    const template = line.slice(at + 1).trim();
    if (at <= 0 || !MCP_HEADER_NAME_PATTERN.test(name) || template === '') return null;
    out.push({ name, template });
  }
  return out;
}

export function CredentialsDialog({
  entry,
  onClose,
}: {
  readonly entry: McpServerEntry;
  readonly onClose: () => void;
}) {
  const { api } = useServices();
  const query = useQuery(credentialsQuery(api, entry.id));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  if (query.data === undefined)
    return (
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('mcpServers.credentials.title', { name: entry.title })}
        errorTitle={t('mcpServers.credentials.loadFailed')}
      >
        {() => null}
      </StateView>
    );
  return <Form entry={entry} credentials={query.data} onClose={onClose} />;
}

function Form({
  entry,
  credentials,
  onClose,
}: {
  readonly entry: McpServerEntry;
  readonly credentials: McpServerCredentials;
  readonly onClose: () => void;
}) {
  const http = entry.transport === 'http';
  const [env, setEnv] = useState(credentials.env.map((mapping) => `${mapping.name}=${mapping.secret}`).join('\n'));
  const [headers, setHeaders] = useState(
    credentials.headers.map((header) => `${header.name}: ${header.template}`).join('\n'),
  );
  const [clientId, setClientId] = useState(credentials.oauthClient?.clientId ?? '');
  const [clientSecret, setClientSecret] = useState('');
  const [scopes, setScopes] = useState((credentials.oauthClient?.scopes ?? []).join(' '));
  const [secretName, setSecretName] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const update = useUpdateCredentials(entry.id);
  const setSecret = useSetSecret(entry.id);
  const pending = update.isPending || setSecret.isPending;

  const submit = (): void => {
    if (pending || !credentials.canChange) return;
    const found: FormFieldError[] = [];
    const parsedEnv = http ? [] : parseEnv(env);
    const parsedHeaders = http ? parseHeaders(headers) : [];
    if (parsedEnv === null) found.push({ fieldId: FIELDS.env, message: t('mcpServers.credentials.envInvalid') });
    if (parsedHeaders === null)
      found.push({ fieldId: FIELDS.headers, message: t('mcpServers.credentials.headersInvalid') });
    const name = secretName.trim();
    if (name !== '' && !MCP_SECRET_NAME_PATTERN.test(name))
      found.push({ fieldId: FIELDS.secretName, message: t('mcpServers.credentials.newNameInvalid') });
    if (name !== '' && secretValue === '')
      found.push({ fieldId: FIELDS.secretValue, message: t('mcpServers.credentials.newValueRequired') });
    setErrors(found);
    if (found.length > 0 || parsedEnv === null || parsedHeaders === null) return;
    const id = clientId.trim();
    const body: UpdateMcpServerCredentialsRequest = http
      ? {
          headers: parsedHeaders,
          oauthClient:
            id === ''
              ? null
              : {
                  clientId: id,
                  scopes: scopes.split(/\s+/).filter((scope) => scope !== ''),
                  ...(clientSecret === '' ? {} : { clientSecret }),
                },
        }
      : { env: parsedEnv };
    update.mutate(body, {
      onSuccess: () => {
        if (name === '') {
          onClose();
          return;
        }
        setSecret.mutate(
          { name, value: secretValue },
          {
            onSuccess: () => {
              onClose();
            },
          },
        );
      },
    });
  };
  const errorOf = (fieldId: string): { readonly error?: CopyText } => {
    const message = errors.find((error) => error.fieldId === fieldId)?.message;
    return message === undefined ? {} : { error: message };
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('mcpServers.credentials.title', { name: entry.title })}
      description={t('mcpServers.credentials.description')}
      submitLabel={t('mcpServers.credentials.submit')}
      onSubmit={submit}
      errors={errors}
      pending={pending}
      size="lg"
    >
      {credentials.canChange ? null : <Callout tone="neutral">{t('mcpServers.credentials.readOnly')}</Callout>}
      {credentials.missing.length === 0 ? null : (
        <Callout tone="warning">
          {t('mcpServers.credentials.missing', { names: credentials.missing.join(', ') })}
        </Callout>
      )}
      <Secrets entry={entry} credentials={credentials} />
      {credentials.canChange ? (
        <>
          <TextField
            id={FIELDS.secretName}
            label={t('mcpServers.credentials.newName')}
            description={t('mcpServers.credentials.newNameHelp')}
            value={secretName}
            onChange={setSecretName}
            autoComplete="off"
            {...errorOf(FIELDS.secretName)}
          />
          <PasswordField
            id={FIELDS.secretValue}
            autoComplete="new-password"
            label={t('mcpServers.credentials.newValue')}
            description={t('mcpServers.credentials.newValueHelp')}
            value={secretValue}
            onChange={setSecretValue}
            {...errorOf(FIELDS.secretValue)}
          />
        </>
      ) : null}
      {http ? (
        <>
          <TextArea
            id={FIELDS.headers}
            label={t('mcpServers.credentials.headers')}
            description={t('mcpServers.credentials.headersHelp', {
              placeholder: TEMPLATE_SYNTAX.placeholder,
              example: TEMPLATE_SYNTAX.example,
            })}
            value={headers}
            onChange={setHeaders}
            rows={3}
            mono
            disabled={!credentials.canChange}
            {...errorOf(FIELDS.headers)}
          />
          <TextField
            id={FIELDS.clientId}
            label={t('mcpServers.credentials.clientId')}
            description={t('mcpServers.credentials.clientIdHelp')}
            value={clientId}
            onChange={setClientId}
            autoComplete="off"
            disabled={!credentials.canChange}
          />
          {clientId.trim() === '' ? null : (
            <>
              <PasswordField
                id={FIELDS.clientSecret}
                autoComplete="new-password"
                label={t('mcpServers.credentials.clientSecret')}
                description={
                  credentials.oauthClient?.hasSecret === true
                    ? t('mcpServers.credentials.clientSecretState.set')
                    : t('mcpServers.credentials.clientSecretState.notSet')
                }
                value={clientSecret}
                onChange={setClientSecret}
                disabled={!credentials.canChange}
              />
              <TextField
                id={FIELDS.scopes}
                label={t('mcpServers.credentials.scopes')}
                description={t('mcpServers.credentials.scopesHelp')}
                value={scopes}
                onChange={setScopes}
                autoComplete="off"
                disabled={!credentials.canChange}
              />
            </>
          )}
        </>
      ) : (
        <TextArea
          id={FIELDS.env}
          label={t('mcpServers.credentials.env')}
          description={t('mcpServers.credentials.envHelp')}
          value={env}
          onChange={setEnv}
          rows={3}
          mono
          disabled={!credentials.canChange}
          {...errorOf(FIELDS.env)}
        />
      )}
    </FormDialog>
  );
}

/** The stored secrets by name ("Set"), and the ones a mapping names that are not stored ("Not set"). */
function Secrets({
  entry,
  credentials,
}: {
  readonly entry: McpServerEntry;
  readonly credentials: McpServerCredentials;
}) {
  const confirm = useConfirm();
  const remove = useDeleteSecret(entry.id);
  const rows = [
    ...credentials.secrets.map((secret) => ({ name: secret.name, stored: true })),
    ...credentials.missing.map((name) => ({ name, stored: false })),
  ];
  return (
    <Stack gap="2">
      <Heading level={3} size="xs">
        {t('mcpServers.credentials.secretsTitle')}
      </Heading>
      {rows.length === 0 ? (
        <Text size="sm" tone="muted">
          {t('mcpServers.credentials.secretsEmpty')}
        </Text>
      ) : (
        <RowList label={t('mcpServers.credentials.secretsTitle')}>
          {rows.map((row) => (
            <ListRow
              key={row.name}
              title={row.name}
              titleMono
              badges={
                <Badge tone={row.stored ? 'success' : 'warning'}>
                  {row.stored ? t('mcpServers.credentials.set') : t('mcpServers.credentials.notSet')}
                </Badge>
              }
              trailing={
                row.stored && credentials.canChange ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={remove.isPending && remove.variables === row.name}
                    onClick={() => {
                      void confirm({
                        title: t('mcpServers.credentials.deleteSecretConfirm.title', { name: row.name }),
                        description: t('mcpServers.credentials.deleteSecretConfirm.description'),
                        confirmLabel: t('mcpServers.credentials.deleteSecretConfirm.confirm'),
                        tone: 'danger',
                      }).then((yes) => {
                        if (yes) remove.mutate(row.name);
                      });
                    }}
                  >
                    {t('mcpServers.credentials.deleteSecret')}
                  </Button>
                ) : undefined
              }
            />
          ))}
        </RowList>
      )}
    </Stack>
  );
}
