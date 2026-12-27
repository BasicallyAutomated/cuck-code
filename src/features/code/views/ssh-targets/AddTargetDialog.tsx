/**
 * Adds an SSH target to the project (A6.1): the device, the project secret that signs in to it (by name), the paired
 * machine it is reached through (one the person holds Direct on) and that machine's folder, the read commands, and
 * the host key to pin: scanned through that machine for the person to check, or pasted. Nothing is trusted on first
 * use: no key, no target.
 */
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  FormDialog,
  Inline,
  NumberField,
  RadioGroup,
  Select,
  Stack,
  Text,
  TextArea,
  TextField,
  type FormFieldError,
} from '@cuckcode/ui';
import { useState } from 'react';
import type { SshHostKeyView } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useAddSshTarget } from './use-ssh-targets.ts';
import { parseReads } from './words.ts';

const FIELDS = ['ssh-name', 'ssh-host', 'ssh-user', 'ssh-secret', 'ssh-machine', 'ssh-root', 'ssh-key'] as const;
type FieldId = (typeof FIELDS)[number];

export function AddTargetDialog(props: {
  readonly projectId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const { create, scan } = useAddSshTarget(props.projectId);
  const secrets = useQuery({
    queryKey: [...CODE_QUERY_KEY, 'secrets', props.projectId],
    queryFn: ({ signal }) => api.listCodeProjectSecrets(props.projectId, { signal }),
  });
  const machines = useQuery({
    queryKey: [...CODE_QUERY_KEY, 'ssh-target-machines'],
    queryFn: ({ signal }) => api.listMachines({ signal }),
  });
  const usable = (machines.data?.machines ?? []).filter(
    (machine) => machine.workerEnabled && (machine.level === 'direct' || machine.level === 'full'),
  );
  const names = (secrets.data?.items ?? []).map((item) => item.name);
  const [form, setForm] = useState({ name: '', host: '', user: '', secret: '', machine: '', root: '', reads: '' });
  const [port, setPort] = useState<number | null>(22);
  const [pasted, setPasted] = useState('');
  const [scanned, setScanned] = useState<readonly SshHostKeyView[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
  };
  const secret = form.secret === '' ? (names[0] ?? '') : form.secret;
  const machineId = form.machine === '' ? (usable[0]?.id ?? '') : form.machine;
  const hostKey = picked ?? pasted.trim();
  const missing: Readonly<Record<FieldId, boolean>> = {
    'ssh-name': form.name.trim() === '',
    'ssh-host': form.host.trim() === '',
    'ssh-user': form.user.trim() === '',
    'ssh-secret': secret === '',
    'ssh-machine': machineId === '',
    'ssh-root': form.root.trim() === '',
    'ssh-key': hostKey === '',
  };
  const errors: FormFieldError[] = tried
    ? FIELDS.filter((field) => missing[field]).map((fieldId) => ({ fieldId, message: t('sshTargets.add.required') }))
    : [];
  const errorOf = (field: FieldId) => (tried && missing[field] ? { error: t('sshTargets.add.required') } : {});

  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('sshTargets.add.title')}
      description={t('sshTargets.add.description')}
      submitLabel={t('sshTargets.add.submit')}
      size="lg"
      pending={create.isPending}
      errors={errors}
      onSubmit={() => {
        setTried(true);
        if (FIELDS.some((field) => missing[field])) return;
        create.mutate(
          {
            name: form.name.trim(),
            host: form.host.trim(),
            port: port ?? 22,
            username: form.user.trim(),
            credentialSecret: secret,
            hostKey,
            viaMachineId: machineId,
            viaRoot: form.root.trim(),
            readCommands: parseReads(form.reads),
          },
          {
            onSuccess: () => {
              props.onOpenChange(false);
            },
          },
        );
      }}
    >
      <Stack gap="3">
        <TextField
          id="ssh-name"
          label={t('sshTargets.add.name')}
          value={form.name}
          onChange={set('name')}
          required
          {...errorOf('ssh-name')}
        />
        <Inline gap="3" wrap>
          <TextField
            id="ssh-host"
            label={t('sshTargets.add.host')}
            value={form.host}
            onChange={set('host')}
            autoComplete="off"
            required
            {...errorOf('ssh-host')}
          />
          <NumberField
            id="ssh-port"
            label={t('sshTargets.add.port')}
            value={port}
            onChange={setPort}
            min={1}
            max={65535}
          />
        </Inline>
        <TextField
          id="ssh-user"
          label={t('sshTargets.add.username')}
          value={form.user}
          onChange={set('user')}
          autoComplete="off"
          required
          {...errorOf('ssh-user')}
        />
        {names.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('sshTargets.add.noSecrets')}
          </Text>
        ) : (
          <Select<string>
            id="ssh-secret"
            label={t('sshTargets.add.credential')}
            description={t('sshTargets.add.credentialHelp')}
            value={secret}
            onChange={set('secret')}
            options={names.map((name) => ({ value: name, label: t('sshTargets.add.option', { name }) }))}
          />
        )}
        {usable.length === 0 ? (
          <Text size="sm" tone="subtle">
            {t('sshTargets.add.noMachines')}
          </Text>
        ) : (
          <Select<string>
            id="ssh-machine"
            label={t('sshTargets.add.machine')}
            value={machineId}
            onChange={set('machine')}
            options={usable.map((machine) => ({
              value: machine.id,
              label: t('sshTargets.add.option', { name: machine.name }),
            }))}
          />
        )}
        <TextField
          id="ssh-root"
          label={t('sshTargets.add.root')}
          description={t('sshTargets.add.rootHelp')}
          value={form.root}
          onChange={set('root')}
          autoComplete="off"
          required
          {...errorOf('ssh-root')}
        />
        <TextField
          id="ssh-reads"
          label={t('sshTargets.add.reads')}
          description={t('sshTargets.add.readsHelp')}
          value={form.reads}
          onChange={set('reads')}
          autoComplete="off"
        />
        <Stack gap="2">
          <Inline gap="2" align="center">
            <Button
              size="sm"
              variant="secondary"
              icon="search"
              loading={scan.isPending}
              disabled={machineId === '' || form.host.trim() === '' || form.root.trim() === ''}
              onClick={() => {
                scan.mutate(
                  { machineId, root: form.root.trim(), host: form.host.trim(), port: port ?? 22 },
                  {
                    onSuccess: (result) => {
                      setScanned(result.keys);
                      setPicked(null);
                    },
                  },
                );
              }}
            >
              {t('sshTargets.add.scan')}
            </Button>
          </Inline>
          {scanned === null ? null : scanned.length === 0 ? (
            <Text size="sm" tone="subtle">
              {t('sshTargets.add.noKeys')}
            </Text>
          ) : (
            <RadioGroup<string>
              id="ssh-key-scanned"
              label={t('sshTargets.add.hostKey')}
              value={picked}
              onChange={setPicked}
              options={scanned.map((key) => ({
                value: key.line,
                label: t('sshTargets.add.scanned', { type: key.type, fingerprint: key.fingerprint }),
              }))}
            />
          )}
          <TextArea
            id="ssh-key"
            label={t('sshTargets.add.hostKey')}
            description={t('sshTargets.add.hostKeyHelp')}
            value={pasted}
            onChange={(value) => {
              setPasted(value);
              setPicked(null);
            }}
            rows={2}
            mono
            {...errorOf('ssh-key')}
          />
        </Stack>
      </Stack>
    </FormDialog>
  );
}
