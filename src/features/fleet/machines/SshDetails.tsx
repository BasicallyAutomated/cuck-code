/**
 * An SSH machine's own part of its card (docs/architecture/ssh-machines.md): where it is and the folder its projects
 * live in, its state (reachable, unreachable, or its host key changed) and why, the pinned host key's fingerprint, a
 * generated key's public line to copy into authorized_keys, and — for its manager — Test, and, after a key change,
 * pinning the key it now presents (read from the machine again and confirmed, never taken from the warning). A re-pin
 * that finds the folder gone (a rebuilt machine) asks to create it there, or for another folder, and pins then. For its
 * owner, Replace key (the credential it signs in with, ./ReplaceSshKeyDialog.tsx) and, after a replace, removing the
 * old key's line from authorized_keys or keeping it.
 */
import { useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  CopyField,
  FormDialog,
  Inline,
  Stack,
  Text,
  TextField,
  useConfirm,
  type FormFieldError,
} from '@cuckcode/ui';
import type { MachineEntry, MachineSshView } from '../../../api/contract/index.ts';
import { formatCount } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { ReplaceSshKeyDialog } from './ReplaceSshKeyDialog.tsx';
import { sshFolderMissing, useAddSshMachine, useSshKeyReplacement, useSshMachineControls } from './use-machines.ts';

const TONE = { reachable: 'success', unreachable: 'neutral', host_key_changed: 'warning' } as const;

export function SshStateBadge({ ssh }: { readonly ssh: MachineSshView }) {
  const t = useCopy();
  return <Badge tone={TONE[ssh.state]}>{t(`machines.ssh.state.${ssh.state}`)}</Badge>;
}

export function SshDetails({ machine, ssh }: { readonly machine: MachineEntry; readonly ssh: MachineSshView }) {
  const t = useCopy();
  const confirm = useConfirm();
  const { retest, update } = useSshMachineControls(machine.id);
  const { scan } = useAddSshMachine();
  // The key being pinned when the machine answered that the folder is not there (the folder dialog is open).
  const [folderFor, setFolderFor] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const { settle } = useSshKeyReplacement(machine.id);
  // What the last removal of a replaced key found (null: none yet).
  const [removed, setRemoved] = useState<number | null>(null);
  const removeOld = async (fingerprint: string) => {
    const ok = await confirm({
      title: t('machines.ssh.replace.old.confirmTitle'),
      description: t('machines.ssh.replace.old.confirmDescription', { fingerprint, user: ssh.username }),
      confirmLabel: t('machines.ssh.replace.old.remove'),
      tone: 'danger',
    });
    if (!ok) return;
    settle.mutate('remove', {
      onSuccess: (result) => {
        setRemoved(result.removed);
      },
    });
  };
  const repin = async () => {
    const ok = await confirm({
      title: t('machines.ssh.repinTitle'),
      description: t('machines.ssh.repinDescription'),
      confirmLabel: t('machines.ssh.repin'),
      tone: 'danger',
    });
    if (!ok) return;
    scan.mutate(
      { host: ssh.host, port: ssh.port },
      {
        onSuccess: (result) => {
          // Only the key it presented to the warning, read again now: the person checked that fingerprint.
          const key = result.keys.find((found) => found.fingerprint === ssh.presentedFingerprint);
          if (key === undefined) return;
          update.mutate(
            { hostKey: key.line },
            {
              onError: (error) => {
                if (sshFolderMissing(error)) setFolderFor(key.line);
              },
            },
          );
        },
      },
    );
  };
  return (
    <Stack gap="2">
      <Text size="sm" mono>
        {t('machines.ssh.details', { user: ssh.username, host: ssh.host, port: String(ssh.port), folder: ssh.folder })}
      </Text>
      <Text size="sm" tone="subtle" mono>
        {t('machines.ssh.fingerprint', { type: ssh.hostKey.type, fingerprint: ssh.hostKey.fingerprint })}
      </Text>
      {ssh.problem === null ? null : (
        <Text size="sm" tone={ssh.state === 'host_key_changed' ? 'warning' : 'subtle'}>
          {t(`machines.ssh.problem.${ssh.problem}`)}
        </Text>
      )}
      {ssh.state === 'host_key_changed' && ssh.presentedFingerprint !== null ? (
        <Text size="sm" tone="warning">
          {t('machines.ssh.presented', { fingerprint: ssh.presentedFingerprint })}
        </Text>
      ) : null}
      {ssh.secret === null ? null : (
        <Text size="sm" tone="subtle">
          {t('machines.ssh.secretUsed', { name: ssh.secret.name })}
        </Text>
      )}
      {ssh.publicKey === null ? null : <CopyField label={t('machines.ssh.publicKey')} value={ssh.publicKey} />}
      {machine.mine && ssh.replacedKey !== null ? (
        <Stack gap="2">
          <Text size="sm" weight="semibold">
            {t('machines.ssh.replace.old.title')}
          </Text>
          <Text size="sm" tone="subtle">
            {t('machines.ssh.replace.old.description', {
              fingerprint: ssh.replacedKey.fingerprint,
              user: ssh.username,
            })}
          </Text>
          <Inline gap="2" wrap>
            <Button
              size="sm"
              variant="danger"
              loading={settle.isPending && settle.variables === 'remove'}
              disabled={settle.isPending}
              onClick={() => {
                const fingerprint = ssh.replacedKey?.fingerprint;
                if (fingerprint !== undefined) void removeOld(fingerprint);
              }}
            >
              {t('machines.ssh.replace.old.remove')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={settle.isPending && settle.variables === 'keep'}
              disabled={settle.isPending}
              onClick={() => {
                setRemoved(null);
                settle.mutate('keep');
              }}
            >
              {t('machines.ssh.replace.old.keep')}
            </Button>
          </Inline>
        </Stack>
      ) : null}
      {removed === null ? null : (
        <Text size="sm" tone={removed > 0 ? 'success' : 'subtle'}>
          {removed > 0
            ? t('machines.ssh.replace.old.removed', { count: formatCount(removed) })
            : t('machines.ssh.replace.old.notFound', { user: ssh.username })}
        </Text>
      )}
      {machine.canManage ? (
        <Inline gap="2" wrap>
          <Button
            size="sm"
            variant="secondary"
            loading={retest.isPending}
            onClick={() => {
              retest.mutate();
            }}
          >
            {t('machines.ssh.test')}
          </Button>
          {ssh.state === 'host_key_changed' && ssh.presentedFingerprint !== null ? (
            <Button
              size="sm"
              variant="danger"
              loading={scan.isPending || update.isPending}
              onClick={() => {
                void repin();
              }}
            >
              {t('machines.ssh.repin')}
            </Button>
          ) : null}
          {machine.mine ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setRemoved(null);
                setReplacing(true);
              }}
            >
              {t('machines.ssh.replace.button')}
            </Button>
          ) : null}
        </Inline>
      ) : null}
      {replacing ? (
        <ReplaceSshKeyDialog
          machineId={machine.id}
          ssh={ssh}
          onClose={() => {
            setReplacing(false);
          }}
        />
      ) : null}
      {folderFor === null ? null : (
        <MissingFolderDialog
          machineId={machine.id}
          ssh={ssh}
          hostKey={folderFor}
          onClose={() => {
            setFolderFor(null);
          }}
        />
      )}
    </Stack>
  );
}

/**
 * The machine answered with the new key, but its folder is not there: create it (as the machine's account, over the
 * same SSH connection the test uses), or pick another folder, then pin. Mounted only while open.
 */
function MissingFolderDialog({
  machineId,
  ssh,
  hostKey,
  onClose,
}: {
  readonly machineId: string;
  readonly ssh: MachineSshView;
  readonly hostKey: string;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  const { update } = useSshMachineControls(machineId);
  const [folder, setFolder] = useState(ssh.folder);
  const [create, setCreate] = useState(true);
  const [tried, setTried] = useState(false);
  // The folder the last pin found missing even so (created or not).
  const [stillMissing, setStillMissing] = useState<string | null>(null);
  const wanted = folder.trim();
  const invalid = !wanted.startsWith('/');
  const fieldError =
    tried && invalid
      ? t('machines.ssh.noFolder.invalid')
      : stillMissing !== null && stillMissing === wanted
        ? t('machines.ssh.noFolder.stillMissing', { folder: stillMissing })
        : null;
  const errors: FormFieldError[] = fieldError === null ? [] : [{ fieldId: 'ssh-missing-folder', message: fieldError }];
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('machines.ssh.noFolder.title')}
      description={t('machines.ssh.noFolder.description', { folder: ssh.folder, user: ssh.username })}
      submitLabel={t('machines.ssh.noFolder.submit')}
      tone="danger"
      pending={update.isPending}
      errors={errors}
      onSubmit={() => {
        setTried(true);
        if (invalid) return;
        update.mutate(
          {
            hostKey,
            ...(wanted === ssh.folder ? {} : { folder: wanted }),
            ...(create ? { createFolder: true } : {}),
          },
          {
            onSuccess: onClose,
            onError: (error) => {
              if (sshFolderMissing(error)) setStillMissing(wanted);
            },
          },
        );
      }}
    >
      <Stack gap="3">
        <TextField
          id="ssh-missing-folder"
          label={t('machines.ssh.noFolder.folder')}
          value={folder}
          onChange={setFolder}
          autoComplete="off"
          required
          {...(fieldError === null ? {} : { error: fieldError })}
        />
        <Checkbox
          id="ssh-missing-folder-create"
          label={t('machines.ssh.noFolder.create')}
          checked={create}
          onChange={setCreate}
        />
      </Stack>
    </FormDialog>
  );
}
