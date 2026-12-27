/**
 * Adds an SSH machine (docs/architecture/ssh-machines.md): a machine this app reaches over plain SSH, with nothing
 * installed on it and no pairing. The person names it and where it is, chooses how it is signed in to (a key made
 * here, a pasted private key with its passphrase, or a project secret holding one), the folder its projects live in
 * and how far the app may use it, then confirms its host key (read from the machine, or pasted): nothing is trusted on
 * first use. "Test connection" signs in and shows who and what the machine is before anything is saved; the add
 * tests it again and saves it only when that passes.
 */
import {
  Button,
  FormDialog,
  Inline,
  NumberField,
  RadioGroup,
  Stack,
  Text,
  TextArea,
  TextField,
  type FormFieldError,
} from '@cuckcode/ui';
import { useState } from 'react';
import type { SshHostKeyView, SshMachineDraft, SshMachineTestResult } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { EMPTY_SSH_CREDENTIAL, useSshCredential, type SshCredentialDraft } from './ssh-credential.ts';
import { SshCredentialFields, SshTestOutcome } from './SshCredentialFields.tsx';
import { useAddSshMachine } from './use-machines.ts';

type Ceiling = 'direct' | 'full';

const FIELDS = ['ssh-m-name', 'ssh-m-host', 'ssh-m-user', 'ssh-m-folder', 'ssh-m-credential', 'ssh-m-key'] as const;
type FieldId = (typeof FIELDS)[number];

export function AddSshMachineDialog(props: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const t = useCopy();
  const { generate, scan, test, create } = useAddSshMachine();
  const [form, setForm] = useState({ name: '', host: '', user: '', folder: '' });
  const [port, setPort] = useState<number | null>(22);
  const [signIn, setSignIn] = useState<SshCredentialDraft>(EMPTY_SSH_CREDENTIAL);
  const [ceiling, setCeiling] = useState<Ceiling>('direct');
  const [pasted, setPasted] = useState('');
  const [scanned, setScanned] = useState<readonly SshHostKeyView[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [tested, setTested] = useState<SshMachineTestResult | null>(null);
  const [tried, setTried] = useState(false);
  const picker = useSshCredential(signIn, props.open);
  const credential = picker.credential;
  const set = (field: keyof typeof form) => (value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setTested(null);
  };
  const hostKey = picked ?? pasted.trim();
  const missing: Readonly<Record<FieldId, boolean>> = {
    'ssh-m-name': form.name.trim() === '',
    'ssh-m-host': form.host.trim() === '',
    'ssh-m-user': form.user.trim() === '',
    'ssh-m-folder': form.folder.trim() === '',
    'ssh-m-credential': credential === null,
    'ssh-m-key': hostKey === '',
  };
  const errors: FormFieldError[] = tried
    ? FIELDS.filter((field) => missing[field]).map((fieldId) => ({ fieldId, message: t('machines.ssh.add.required') }))
    : [];
  const errorOf = (field: FieldId) => (tried && missing[field] ? { error: t('machines.ssh.add.required') } : {});
  const draft = (): SshMachineDraft | null =>
    credential === null || FIELDS.some((field) => field !== 'ssh-m-name' && missing[field])
      ? null
      : {
          host: form.host.trim(),
          port: port ?? 22,
          username: form.user.trim(),
          credential,
          hostKey,
          folder: form.folder.trim(),
        };

  return (
    <FormDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('machines.ssh.add.title')}
      description={t('machines.ssh.add.description')}
      submitLabel={t('machines.ssh.add.submit')}
      size="lg"
      pending={create.isPending}
      errors={errors}
      onSubmit={() => {
        setTried(true);
        const body = draft();
        if (body === null || missing['ssh-m-name']) return;
        create.mutate(
          { ...body, name: form.name.trim(), ceiling },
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
          id="ssh-m-name"
          label={t('machines.ssh.add.name')}
          value={form.name}
          onChange={set('name')}
          required
          {...errorOf('ssh-m-name')}
        />
        <Inline gap="3" wrap>
          <TextField
            id="ssh-m-host"
            label={t('machines.ssh.add.host')}
            value={form.host}
            onChange={set('host')}
            autoComplete="off"
            required
            {...errorOf('ssh-m-host')}
          />
          <NumberField
            id="ssh-m-port"
            label={t('machines.ssh.add.port')}
            value={port}
            onChange={setPort}
            min={1}
            max={65535}
          />
        </Inline>
        <TextField
          id="ssh-m-user"
          label={t('machines.ssh.add.username')}
          value={form.user}
          onChange={set('user')}
          autoComplete="off"
          required
          {...errorOf('ssh-m-user')}
        />
        <TextField
          id="ssh-m-folder"
          label={t('machines.ssh.add.folder')}
          description={t('machines.ssh.add.folderHelp')}
          value={form.folder}
          onChange={set('folder')}
          autoComplete="off"
          required
          {...errorOf('ssh-m-folder')}
        />
        <SshCredentialFields
          idPrefix="ssh-m"
          draft={signIn}
          onChange={(next) => {
            setSignIn(next);
            setTested(null);
          }}
          picker={picker}
          generating={generate.isPending}
          onGenerate={() => {
            generate.mutate(undefined, {
              onSuccess: (key) => {
                setSignIn((current) => ({ ...current, key }));
              },
            });
          }}
          generatedHelp={t('machines.ssh.add.generated')}
          {...errorOf('ssh-m-credential')}
        />
        <RadioGroup<Ceiling>
          id="ssh-m-ceiling"
          label={t('machines.ssh.add.ceiling')}
          description={t(`machines.ssh.add.ceilingHint.${ceiling}`)}
          value={ceiling}
          onChange={setCeiling}
          orientation="horizontal"
          options={[
            { value: 'direct', label: t('machines.level.direct') },
            { value: 'full', label: t('machines.level.full') },
          ]}
        />
        <Stack gap="2">
          <Inline gap="2" align="center">
            <Button
              size="sm"
              variant="secondary"
              icon="search"
              loading={scan.isPending}
              disabled={form.host.trim() === ''}
              onClick={() => {
                scan.mutate(
                  { host: form.host.trim(), port: port ?? 22 },
                  {
                    onSuccess: (result) => {
                      setScanned(result.keys);
                      setPicked(null);
                      setTested(null);
                    },
                  },
                );
              }}
            >
              {t('machines.ssh.add.scan')}
            </Button>
          </Inline>
          {scanned === null ? null : scanned.length === 0 ? (
            <Text size="sm" tone="subtle">
              {t('machines.ssh.add.noKeys')}
            </Text>
          ) : (
            <RadioGroup<string>
              id="ssh-m-key-scanned"
              label={t('machines.ssh.add.hostKey')}
              value={picked}
              onChange={(next) => {
                setPicked(next);
                setTested(null);
              }}
              options={scanned.map((item) => ({
                value: item.line,
                label: t('machines.ssh.add.scanned', { type: item.type, fingerprint: item.fingerprint }),
              }))}
            />
          )}
          <TextArea
            id="ssh-m-key"
            label={t('machines.ssh.add.hostKey')}
            description={t('machines.ssh.add.hostKeyHelp')}
            value={pasted}
            onChange={(value) => {
              setPasted(value);
              setPicked(null);
              setTested(null);
            }}
            rows={2}
            mono
            {...errorOf('ssh-m-key')}
          />
        </Stack>
        <Stack gap="2">
          <Inline gap="2" align="center">
            <Button
              size="sm"
              variant="secondary"
              icon="check"
              loading={test.isPending}
              disabled={draft() === null}
              onClick={() => {
                const body = draft();
                if (body !== null) test.mutate(body, { onSuccess: setTested });
              }}
            >
              {t('machines.ssh.add.test')}
            </Button>
          </Inline>
          {tested === null ? null : <SshTestOutcome result={tested} />}
        </Stack>
      </Stack>
    </FormDialog>
  );
}
