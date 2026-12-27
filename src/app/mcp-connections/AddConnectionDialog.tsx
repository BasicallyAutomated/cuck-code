/**
 * Add a Claude Code connection: a name, which client it is, and the projects it reaches. A new connection can only
 * read; its token (and the command that adds it to Claude Code) is shown ONCE, then forgotten. Mount it only while
 * open.
 *
 * It reaches NAMED projects only (L.5, L.11): the one person holds every permission here, so a connection reaching
 * everything would read every project on this computer. At least one project must be chosen.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { McpClient, McpConnectionCreated, McpConnectionList } from '../../api/contract/index.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/index.ts';
import { t } from '../../copy/index.ts';
import {
  CheckboxGroup,
  FormDialog,
  RadioGroup,
  SecretDialog,
  TextField,
  useToast,
  type FormFieldError,
} from '@cuckcode/ui';
import { projectsQuery } from '../code/projects.ts';
import { CLIENT_KEYS } from './copy-keys.ts';
import { MCP_KEYS } from './queries.ts';

const FIELDS = {
  label: 'mcp-connection-label',
  client: 'mcp-connection-client',
  projects: 'mcp-connection-projects',
};
const CLIENTS = ['claude-code', 'claude-ai', 'other'] as const satisfies readonly McpClient[];

/** A name Claude Code accepts for the server entry: letters, digits and dashes. */
const serverNameOf = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'code';

export function AddConnectionDialog({ onClose }: { readonly onClose: () => void }) {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const projects = useQuery(projectsQuery(api));
  const [projectIds, setProjectIds] = useState<readonly string[]>([]);
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<McpClient>('claude-code');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const [created, setCreated] = useState<McpConnectionCreated | null>(null);
  const create = useMutation({
    mutationFn: () =>
      api.createMcpConnection({
        label: label.trim(),
        client: kind,
        // No organisation to reach (L.11): the named projects are the whole reach.
        orgIds: [],
        projectIds,
      }),
    onSuccess: (answer) => {
      client.setQueryData<McpConnectionList>(MCP_KEYS.connections, (list) =>
        list === undefined ? list : { ...list, connections: [...list.connections, answer.connection] },
      );
      setCreated(answer);
    },
    onError: (error) => {
      toast.show({
        title: t('mcpConnections.saveFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const endpoint = client.getQueryData<McpConnectionList>(MCP_KEYS.connections)?.endpointUrl ?? '';

  if (created !== null) {
    return (
      <SecretDialog
        open
        onClose={onClose}
        title={t('mcpConnections.created.title')}
        doneLabel={t('mcpConnections.created.done')}
        secrets={[
          { id: 'token', label: t('mcpConnections.created.token'), value: created.token },
          {
            id: 'command',
            label: t('mcpConnections.created.command'),
            value: t('mcpConnections.created.commandTemplate', {
              name: serverNameOf(created.connection.label),
              url: endpoint,
              token: created.token,
            }),
          },
        ]}
      />
    );
  }

  const submit = (): void => {
    if (create.isPending) return;
    const found: FormFieldError[] = [];
    if (label.trim() === '') found.push({ fieldId: FIELDS.label, message: t('mcpConnections.dialog.labelRequired') });
    if (projectIds.length === 0)
      found.push({ fieldId: FIELDS.projects, message: t('mcpConnections.dialog.projectsRequired') });
    setErrors(found);
    if (found.length === 0) create.mutate();
  };
  const errorOf = (id: string) => errors.find((error) => error.fieldId === id)?.message;
  const labelError = errorOf(FIELDS.label);
  const projectsError = errorOf(FIELDS.projects);

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('mcpConnections.dialog.title')}
      submitLabel={t('mcpConnections.dialog.submit')}
      onSubmit={submit}
      errors={errors}
      pending={create.isPending}
    >
      <TextField
        id={FIELDS.label}
        label={t('mcpConnections.dialog.labelLabel')}
        placeholder={t('mcpConnections.dialog.labelPlaceholder')}
        value={label}
        onChange={setLabel}
        required
        autoComplete="off"
        {...(labelError === undefined ? {} : { error: labelError })}
      />
      <RadioGroup<McpClient>
        id={FIELDS.client}
        label={t('mcpConnections.dialog.clientLabel')}
        value={kind}
        onChange={setKind}
        options={CLIENTS.map((value) => ({
          value,
          label: t(CLIENT_KEYS[value]),
          ...(value === 'claude-ai' ? { description: t('mcpConnections.alwaysReadOnly') } : {}),
        }))}
      />
      <CheckboxGroup<string>
        id={FIELDS.projects}
        label={t('mcpConnections.dialog.projectsLabel')}
        description={t('mcpConnections.dialog.projectsDescription')}
        groups={[
          {
            id: 'projects',
            options: (projects.data?.data ?? []).map((project) => ({
              value: project.id,
              label: t('mcpConnections.dataName', { name: project.name }),
            })),
          },
        ]}
        value={projectIds}
        onChange={setProjectIds}
        required
        {...(projectsError === undefined ? {} : { error: projectsError })}
      />
    </FormDialog>
  );
}
