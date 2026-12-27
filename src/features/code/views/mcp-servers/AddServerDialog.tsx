/**
 * Add an MCP server to the registry (A5.3): its level (only the ones this person may write), a name the agent calls it
 * by, how it runs (a program in the project's sandbox, or a remote address reached from it), the hosts it may reach
 * through the sandbox's network, and the tools that only read (they run without asking; every other tool asks).
 * Mount it only while open.
 */
import { useState } from 'react';
import {
  MCP_SERVER_LEVELS,
  MCP_SERVER_NAME_PATTERN,
  MCP_SERVER_TRANSPORTS,
  type McpServerLevel,
  type McpServerTransport,
} from '../../../../api/contract/index.ts';
import { t, type CopyText } from '../../../../copy/index.ts';
import { FormDialog, RadioGroup, TextArea, TextField, type FormFieldError } from '@cuckcode/ui';
import { useCreateServer } from './queries.ts';

const FIELDS = {
  level: 'mcp-server-level',
  name: 'mcp-server-name',
  title: 'mcp-server-title',
  description: 'mcp-server-description',
  transport: 'mcp-server-transport',
  command: 'mcp-server-command',
  args: 'mcp-server-args',
  url: 'mcp-server-url',
  hosts: 'mcp-server-hosts',
  reads: 'mcp-server-reads',
} as const;

/** One entry per non-empty line. */
const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

export function AddServerDialog({
  canWrite,
  onClose,
}: {
  readonly canWrite: Readonly<Record<McpServerLevel, boolean>>;
  readonly onClose: () => void;
}) {
  const levels = MCP_SERVER_LEVELS.filter((level) => canWrite[level]);
  const [level, setLevel] = useState<McpServerLevel>(levels.includes('org') ? 'org' : (levels[0] ?? 'personal'));
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [transport, setTransport] = useState<McpServerTransport>('stdio');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [url, setUrl] = useState('');
  const [hosts, setHosts] = useState('');
  const [reads, setReads] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const create = useCreateServer(onClose);

  const submit = (): void => {
    if (create.isPending) return;
    const found: FormFieldError[] = [];
    if (!MCP_SERVER_NAME_PATTERN.test(name))
      found.push({ fieldId: FIELDS.name, message: t('mcpServers.dialog.nameInvalid') });
    if (title.trim() === '') found.push({ fieldId: FIELDS.title, message: t('mcpServers.dialog.titleRequired') });
    if (transport === 'stdio' && command.trim() === '')
      found.push({ fieldId: FIELDS.command, message: t('mcpServers.dialog.commandRequired') });
    if (transport === 'http' && url.trim() === '')
      found.push({ fieldId: FIELDS.url, message: t('mcpServers.dialog.urlRequired') });
    setErrors(found);
    if (found.length > 0) return;
    create.mutate({
      level,
      name,
      title: title.trim(),
      description: description.trim(),
      transport,
      ...(transport === 'stdio' ? { command: command.trim(), args: lines(args) } : { url: url.trim() }),
      hosts: lines(hosts),
      readOnlyTools: lines(reads),
    });
  };
  const errorOf = (id: string): { readonly error?: CopyText } => {
    const message = errors.find((error) => error.fieldId === id)?.message;
    return message === undefined ? {} : { error: message };
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('mcpServers.dialog.title')}
      submitLabel={t('mcpServers.dialog.submit')}
      onSubmit={submit}
      errors={errors}
      pending={create.isPending}
    >
      <RadioGroup<McpServerLevel>
        id={FIELDS.level}
        label={t('mcpServers.dialog.level')}
        value={level}
        onChange={setLevel}
        orientation="horizontal"
        options={levels.map((value) => ({ value, label: t(`mcpServers.level.${value}`) }))}
      />
      <TextField
        id={FIELDS.name}
        label={t('mcpServers.dialog.name')}
        description={t('mcpServers.dialog.nameHelp')}
        value={name}
        onChange={setName}
        required
        autoComplete="off"
        {...errorOf(FIELDS.name)}
      />
      <TextField
        id={FIELDS.title}
        label={t('mcpServers.dialog.titleField')}
        value={title}
        onChange={setTitle}
        required
        autoComplete="off"
        {...errorOf(FIELDS.title)}
      />
      <TextArea
        id={FIELDS.description}
        label={t('mcpServers.dialog.description')}
        value={description}
        onChange={setDescription}
        rows={2}
      />
      <RadioGroup<McpServerTransport>
        id={FIELDS.transport}
        label={t('mcpServers.dialog.transport')}
        value={transport}
        onChange={setTransport}
        options={MCP_SERVER_TRANSPORTS.map((value) => ({ value, label: t(`mcpServers.transport.${value}`) }))}
      />
      {transport === 'stdio' ? (
        <>
          <TextField
            id={FIELDS.command}
            label={t('mcpServers.dialog.command')}
            description={t('mcpServers.dialog.commandHelp')}
            value={command}
            onChange={setCommand}
            required
            autoComplete="off"
            {...errorOf(FIELDS.command)}
          />
          <TextArea
            id={FIELDS.args}
            label={t('mcpServers.dialog.args')}
            description={t('mcpServers.dialog.argsHelp')}
            value={args}
            onChange={setArgs}
            rows={3}
            mono
          />
        </>
      ) : (
        <TextField
          id={FIELDS.url}
          label={t('mcpServers.dialog.url')}
          description={t('mcpServers.dialog.urlHelp')}
          value={url}
          onChange={setUrl}
          required
          autoComplete="off"
          {...errorOf(FIELDS.url)}
        />
      )}
      <TextArea
        id={FIELDS.hosts}
        label={t('mcpServers.dialog.hosts')}
        description={t('mcpServers.dialog.hostsHelp')}
        value={hosts}
        onChange={setHosts}
        rows={2}
        mono
      />
      <TextArea
        id={FIELDS.reads}
        label={t('mcpServers.dialog.readOnlyTools')}
        description={t('mcpServers.dialog.readOnlyToolsHelp')}
        value={reads}
        onChange={setReads}
        rows={2}
        mono
      />
    </FormDialog>
  );
}
