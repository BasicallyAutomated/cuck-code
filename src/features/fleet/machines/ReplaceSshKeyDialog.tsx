/**
 * Replace key (2026-11-30; docs/architecture/ssh-machines.md § Replacing the key): the machine's owner gives it
 * another credential to sign in with — a key made here (its public line shown, with a copy button), a pasted private
 * key, or a project secret. Not the server's host key (that is). Each step is its own button:
 *  - optionally, add the new public line to the account's ~/.ssh/authorized_keys over the CURRENT connection;
 *  - test the new key (nothing changes);
 *  - switch: tested again first; a failed test keeps the current key and says what the machine answered.
 * The replaced key's line is then offered for removal on the card (SshDetails). Mounted only while open.
 */
import { Button, FormDialog, Inline, Stack, Text, type FormFieldError } from '@cuckcode/ui';
import { useState } from 'react';
import type {
  InstallSshMachineKeyResult,
  MachineSshView,
  SshMachineProblem,
  SshMachineTestResult,
} from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { EMPTY_SSH_CREDENTIAL, useSshCredential, type SshCredentialDraft } from './ssh-credential.ts';
import { SshCredentialFields, SshTestOutcome } from './SshCredentialFields.tsx';
import { sshProblemOf, useAddSshMachine, useSshKeyReplacement } from './use-machines.ts';

const CREDENTIAL_FIELD = 'ssh-r-credential';

export function ReplaceSshKeyDialog({
  machineId,
  ssh,
  onClose,
}: {
  readonly machineId: string;
  readonly ssh: MachineSshView;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const { generate } = useAddSshMachine();
  const { test, install, replace } = useSshKeyReplacement(machineId);
  const [signIn, setSignIn] = useState<SshCredentialDraft>(EMPTY_SSH_CREDENTIAL);
  const [tested, setTested] = useState<SshMachineTestResult | null>(null);
  const [installed, setInstalled] = useState<InstallSshMachineKeyResult | null>(null);
  const [installProblem, setInstallProblem] = useState<SshMachineProblem | null>(null);
  const [switchProblem, setSwitchProblem] = useState<SshMachineProblem | null>(null);
  const [tried, setTried] = useState(false);
  const picker = useSshCredential(signIn, true);
  const credential = picker.credential;
  const missing = tried && credential === null;
  const errors: FormFieldError[] = missing
    ? [{ fieldId: CREDENTIAL_FIELD, message: t('machines.ssh.replace.required') }]
    : [];
  const changed = (next: SshCredentialDraft) => {
    setSignIn(next);
    setTested(null);
    setInstalled(null);
    setInstallProblem(null);
    setSwitchProblem(null);
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('machines.ssh.replace.title')}
      description={t('machines.ssh.replace.description', { user: ssh.username, host: ssh.host })}
      submitLabel={t('machines.ssh.replace.submit')}
      size="lg"
      pending={replace.isPending}
      errors={errors}
      onSubmit={() => {
        setTried(true);
        if (credential === null) return;
        setSwitchProblem(null);
        replace.mutate(credential, {
          onSuccess: onClose,
          onError: (error) => {
            setSwitchProblem(sshProblemOf(error));
          },
        });
      }}
    >
      <Stack gap="4">
        <SshCredentialFields
          idPrefix="ssh-r"
          draft={signIn}
          onChange={changed}
          picker={picker}
          generating={generate.isPending}
          onGenerate={() => {
            generate.mutate(undefined, {
              onSuccess: (key) => {
                changed({ ...signIn, key });
              },
            });
          }}
          generatedHelp={t('machines.ssh.replace.generatedHelp', { user: ssh.username })}
          {...(missing ? { error: t('machines.ssh.replace.required') } : {})}
        />
        <Stack gap="2">
          <Text size="sm" tone="subtle">
            {t('machines.ssh.replace.installHelp', { user: ssh.username })}
          </Text>
          <Inline gap="2">
            <Button
              size="sm"
              variant="secondary"
              icon="plus"
              loading={install.isPending}
              disabled={credential === null}
              onClick={() => {
                if (credential === null) return;
                setInstallProblem(null);
                install.mutate(credential, {
                  onSuccess: setInstalled,
                  onError: (error) => {
                    setInstallProblem(sshProblemOf(error));
                  },
                });
              }}
            >
              {t('machines.ssh.replace.install')}
            </Button>
          </Inline>
          {installed === null ? null : (
            <Text size="sm" tone="success">
              {t(installed.added ? 'machines.ssh.replace.installed' : 'machines.ssh.replace.alreadyInstalled', {
                fingerprint: installed.fingerprint,
              })}
            </Text>
          )}
          {installProblem === null ? null : (
            <Text size="sm" tone="danger">
              {t('machines.ssh.replace.installProblem', { problem: t(`machines.ssh.problem.${installProblem}`) })}
            </Text>
          )}
        </Stack>
        <Stack gap="2">
          <Inline gap="2">
            <Button
              size="sm"
              variant="secondary"
              icon="check"
              loading={test.isPending}
              disabled={credential === null}
              onClick={() => {
                if (credential !== null) test.mutate(credential, { onSuccess: setTested });
              }}
            >
              {t('machines.ssh.replace.test')}
            </Button>
          </Inline>
          {tested === null ? null : <SshTestOutcome result={tested} />}
        </Stack>
        {switchProblem === null ? null : (
          <Text size="sm" tone="danger">
            {t('machines.ssh.replace.switchFailed', { problem: t(`machines.ssh.problem.${switchProblem}`) })}
          </Text>
        )}
      </Stack>
    </FormDialog>
  );
}
