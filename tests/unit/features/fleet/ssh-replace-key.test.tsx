/**
 * Replace key (docs/architecture/ssh-machines.md › Replacing the key) on an SSH machine's card, against a fake API:
 * its owner pastes another key, may add it to authorized_keys over the current connection, tests it, and switches; a
 * switch whose test fails keeps the dialog open with the machine's own answer (the old key still used, no toast);
 * after a switch the old key's line is removed only after a confirmation, or kept. Someone who does not own the
 * machine is not offered it (the control).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiRequestError } from '../../../../src/api/client.ts';
import type {
  MachineEntry,
  MachineSshView,
  SettleSshMachineReplacedKeyRequest,
  SshMachineCredential,
  UpdateSshMachineRequest,
} from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SshDetails } from '../../../../src/features/fleet/machines/SshDetails.tsx';
import { SSH_NAS, SSH_REPLACED_KEY } from '../../../../src/mocks/machines.mock.ts';
import { createFakeApi, createTestServices, TestProviders } from '../../shell/harness.tsx';

function sshOf(machine: MachineEntry): MachineSshView {
  if (machine.ssh === undefined) throw new Error(`${machine.name} has no ssh view`);
  return machine.ssh;
}
const base = sshOf(SSH_NAS);
const PRIVATE_KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nnot-a-real-key\n-----END OPENSSH PRIVATE KEY-----';
const NEW_FINGERPRINT = 'SHA256:newnewnewnewnewnewnewnewnewnewnewnewnewnew0';

afterEach(() => {
  cleanup();
});

const refusal = (code: 'ssh_auth_failed') =>
  new ApiRequestError({ code, message: `refused: ${code}`, retryable: false, requestId: 'req-test' });

function renderCard(options: {
  readonly machine?: MachineEntry;
  readonly switchAnswer?: (body: UpdateSshMachineRequest) => Promise<MachineEntry>;
}) {
  const machine = options.machine ?? SSH_NAS;
  const ssh = sshOf(machine);
  const calls = {
    tests: [] as SshMachineCredential[],
    installs: [] as SshMachineCredential[],
    switches: [] as UpdateSshMachineRequest[],
    settles: [] as SettleSshMachineReplacedKeyRequest[],
  };
  const api = createFakeApi({
    testSshMachineCredential: (_id, body) => {
      calls.tests.push(body.credential);
      return Promise.resolve({
        ok: true,
        problem: null,
        presentedFingerprint: null,
        user: 'builder',
        system: 'Linux x86_64',
        git: null,
        folder: ssh.folder,
      });
    },
    installSshMachineKey: (_id, body) => {
      calls.installs.push(body.credential);
      return Promise.resolve({ publicKey: 'ssh-ed25519 AAAA', fingerprint: NEW_FINGERPRINT, added: true });
    },
    updateSshMachine: (_id, body) => {
      calls.switches.push(body);
      return (options.switchAnswer ?? (() => Promise.resolve(machine)))(body);
    },
    settleSshMachineReplacedKey: (_id, body) => {
      calls.settles.push(body);
      return Promise.resolve({
        removed: body.action === 'remove' ? 1 : 0,
        machine: { ...machine, ssh: { ...ssh, replacedKey: null } },
      });
    },
  });
  render(
    <TestProviders services={createTestServices({ api })}>
      <SshDetails machine={machine} ssh={ssh} />
    </TestProviders>,
  );
  return calls;
}

async function openWithPastedKey() {
  await userEvent.click(screen.getByRole('button', { name: t('machines.ssh.replace.button') }));
  const dialog = await screen.findByRole('dialog', { name: t('machines.ssh.replace.title') });
  await userEvent.click(within(dialog).getByRole('radio', { name: t('machines.ssh.add.credentialKind.key') }));
  await userEvent.type(within(dialog).getByLabelText(t('machines.ssh.add.privateKey')), PRIVATE_KEY);
  return dialog;
}

describe('replacing an SSH machine’s sign-in key', () => {
  it('a failed switch keeps the dialog with the machine’s answer; added and tested, the switch closes it', async () => {
    let accept = false;
    const calls = renderCard({
      switchAnswer: () => (accept ? Promise.resolve(SSH_NAS) : Promise.reject(refusal('ssh_auth_failed'))),
    });
    const dialog = await openWithPastedKey();
    const credential = { kind: 'key', privateKey: PRIVATE_KEY };
    // Switching before the key is in authorized_keys: refused, the old key kept, said in the dialog (no toast).
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.replace.submit') }));
    expect(
      await within(dialog).findByText(
        t('machines.ssh.replace.switchFailed', { problem: t('machines.ssh.problem.auth_failed') }),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(t('machines.ssh.replace.switchError'))).not.toBeInTheDocument();
    // Added over the current connection, then tested.
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.replace.install') }));
    expect(
      await within(dialog).findByText(t('machines.ssh.replace.installed', { fingerprint: NEW_FINGERPRINT })),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.replace.test') }));
    expect(await within(dialog).findByText(/Signed in as builder/)).toBeInTheDocument();
    accept = true;
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.replace.submit') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('machines.ssh.replace.title') })).not.toBeInTheDocument();
    });
    expect(calls.installs).toEqual([credential]);
    expect(calls.tests).toEqual([credential]);
    expect(calls.switches).toEqual([{ credential }, { credential }]);
  });

  it('the old key is removed only after a confirmation, or kept', async () => {
    const machine: MachineEntry = { ...SSH_NAS, ssh: { ...base, replacedKey: SSH_REPLACED_KEY } };
    const calls = renderCard({ machine });
    expect(screen.getByText(t('machines.ssh.replace.old.title'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('machines.ssh.replace.old.remove') }));
    const confirm = await screen.findByRole('alertdialog', { name: t('machines.ssh.replace.old.confirmTitle') });
    // Cancelled: nothing is sent.
    await userEvent.click(within(confirm).getByRole('button', { name: t('ui.confirm.cancel') }));
    expect(calls.settles).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: t('machines.ssh.replace.old.remove') }));
    const again = await screen.findByRole('alertdialog', { name: t('machines.ssh.replace.old.confirmTitle') });
    await userEvent.click(within(again).getByRole('button', { name: t('machines.ssh.replace.old.remove') }));
    expect(await screen.findByText(t('machines.ssh.replace.old.removed', { count: '1' }))).toBeInTheDocument();
    expect(calls.settles).toEqual([{ action: 'remove' }]);
    await userEvent.click(screen.getByRole('button', { name: t('machines.ssh.replace.old.keep') }));
    expect(calls.settles).toEqual([{ action: 'remove' }, { action: 'keep' }]);
  });

  it('is not offered on a machine someone else owns (the control)', () => {
    renderCard({ machine: { ...SSH_NAS, mine: false, ssh: { ...base, replacedKey: SSH_REPLACED_KEY } } });
    expect(screen.queryByRole('button', { name: t('machines.ssh.replace.button') })).not.toBeInTheDocument();
    expect(screen.queryByText(t('machines.ssh.replace.old.title'))).not.toBeInTheDocument();
  });
});
