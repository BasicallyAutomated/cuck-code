/**
 * How an SSH machine signs in, as the add dialog and Replace key both ask it (docs/architecture/ssh-machines.md): a key
 * made here (its public line shown, with a copy button, for the account's authorized_keys), a pasted OpenSSH private
 * key, or a project secret holding one, with the passphrase when the key has one. Controlled: the dialog keeps the
 * draft; `useSshCredential` (./ssh-credential.ts) turns it into the credential the API takes (null while incomplete).
 */
import {
  Button,
  CopyField,
  Inline,
  PasswordField,
  RadioGroup,
  Select,
  Stack,
  Text,
  TextArea,
  type CopyText,
} from '@cuckcode/ui';
import type { SshMachineTestResult } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  SSH_CREDENTIAL_KINDS,
  type SshCredentialDraft,
  type SshCredentialKind,
  type useSshCredential,
} from './ssh-credential.ts';

export function SshCredentialFields({
  idPrefix,
  draft,
  onChange,
  picker,
  onGenerate,
  generating,
  generatedHelp,
  error,
}: {
  /** The fields' ids: `<prefix>-credential`, `-private-key`, `-project`, `-secret`, `-passphrase`. */
  readonly idPrefix: 'ssh-m' | 'ssh-r';
  readonly draft: SshCredentialDraft;
  readonly onChange: (next: SshCredentialDraft) => void;
  readonly picker: ReturnType<typeof useSshCredential>;
  readonly onGenerate: () => void;
  readonly generating: boolean;
  /** What to do with a made key's public line. */
  readonly generatedHelp: CopyText;
  readonly error?: CopyText;
}) {
  const t = useCopy();
  const set = (patch: Partial<SshCredentialDraft>) => {
    onChange({ ...draft, ...patch });
  };
  return (
    <Stack gap="3">
      <RadioGroup<SshCredentialKind>
        id={`${idPrefix}-credential`}
        label={t('machines.ssh.add.credential')}
        value={draft.kind}
        onChange={(kind) => {
          set({ kind });
        }}
        options={SSH_CREDENTIAL_KINDS.map((value) => ({ value, label: t(`machines.ssh.add.credentialKind.${value}`) }))}
        {...(error === undefined ? {} : { error })}
      />
      {draft.kind === 'generated' ? (
        draft.key === null ? (
          <Inline gap="2">
            <Button size="sm" variant="secondary" icon="plus" loading={generating} onClick={onGenerate}>
              {t('machines.ssh.add.generate')}
            </Button>
          </Inline>
        ) : (
          <CopyField label={t('machines.ssh.publicKey')} description={generatedHelp} value={draft.key.publicKey} />
        )
      ) : null}
      {draft.kind === 'key' ? (
        <TextArea
          id={`${idPrefix}-private-key`}
          label={t('machines.ssh.add.privateKey')}
          description={t('machines.ssh.add.privateKeyHelp')}
          value={draft.privateKey}
          onChange={(privateKey) => {
            set({ privateKey });
          }}
          rows={4}
          mono
        />
      ) : null}
      {draft.kind === 'secret' ? (
        <Stack gap="3">
          <Select<string>
            id={`${idPrefix}-project`}
            label={t('machines.ssh.add.project')}
            value={picker.project}
            onChange={(projectId) => {
              set({ projectId, secretName: '' });
            }}
            options={picker.projectList.map((item) => ({
              value: item.id,
              label: t('machines.ssh.add.option', { name: item.name }),
            }))}
          />
          {picker.names.length === 0 ? (
            <Text size="sm" tone="subtle">
              {t('machines.ssh.add.noSecrets')}
            </Text>
          ) : (
            <Select<string>
              id={`${idPrefix}-secret`}
              label={t('machines.ssh.add.secret')}
              value={picker.secret}
              onChange={(secretName) => {
                set({ secretName });
              }}
              options={picker.names.map((name) => ({ value: name, label: t('machines.ssh.add.option', { name }) }))}
            />
          )}
        </Stack>
      ) : null}
      {draft.kind === 'generated' ? null : (
        <PasswordField
          id={`${idPrefix}-passphrase`}
          label={t('machines.ssh.add.passphrase')}
          value={draft.passphrase}
          onChange={(passphrase) => {
            set({ passphrase });
          }}
          autoComplete="new-password"
        />
      )}
    </Stack>
  );
}

/** What a test found: who and what the machine is, or the probe's problem in its own words. */
export function SshTestOutcome({ result }: { readonly result: SshMachineTestResult }) {
  const t = useCopy();
  if (result.ok)
    return (
      <Text size="sm" tone="success">
        {t('machines.ssh.add.testOk', {
          user: result.user ?? '?',
          system: result.system ?? '?',
          git: result.git ?? t('machines.ssh.add.noGit'),
          folder: result.folder ?? '',
        })}
      </Text>
    );
  return (
    <Text size="sm" tone="danger">
      {result.problem === null ? t('machines.ssh.add.testFailed') : t(`machines.ssh.problem.${result.problem}`)}
    </Text>
  );
}
