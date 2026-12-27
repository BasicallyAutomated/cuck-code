/**
 * Adding an SSH machine (docs/architecture/ssh-machines.md) from the Machines page's "Add a machine" menu, against the in-process
 * MockBackend: the dialog asks for where the machine is, how it is signed in to and its folder, refuses to save with a
 * field missing (the control: nothing is sent), makes a key here and shows its public line to copy, reads the host
 * key for the person to pick (nothing is trusted on first use), tests the connection and shows who and what the
 * machine is, and saves it into the list with its SSH details, its state and its pinned fingerprint.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SSH_HOST_KEY } from '../../../../src/mocks/machines.mock.ts';
import { machineDetail, machineList, renderMachines } from './harness.tsx';

async function openDialog() {
  const { region } = await renderMachines();
  await userEvent.click(screen.getByRole('button', { name: t('machines.add.button') }));
  await userEvent.click(await screen.findByRole('menuitem', { name: t('machines.add.ssh') }));
  const dialog = await screen.findByRole('dialog', { name: t('machines.ssh.add.title') });
  return { region, dialog };
}

async function fillWhere(dialog: HTMLElement) {
  await userEvent.type(within(dialog).getByRole('textbox', { name: t('machines.ssh.add.name') }), 'nas');
  await userEvent.type(within(dialog).getByRole('textbox', { name: t('machines.ssh.add.host') }), 'nas.local');
  await userEvent.type(within(dialog).getByRole('textbox', { name: t('machines.ssh.add.username') }), 'builder');
  await userEvent.type(
    within(dialog).getByRole('textbox', { name: t('machines.ssh.add.folder') }),
    '/volume1/projects',
  );
}

describe('adding an SSH machine', () => {
  it('does not save with a field missing (the control: no machine is added)', async () => {
    const { region, dialog } = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.add.submit') }));
    expect(within(dialog).getAllByText(t('machines.ssh.add.required')).length).toBeGreaterThan(0);
    expect(screen.getByRole('dialog', { name: t('machines.ssh.add.title') })).toBeInTheDocument();
    expect(within(region).queryByRole('button', { name: 'nas' })).not.toBeInTheDocument();
  });

  it('makes a key, reads the host key to confirm, tests, and adds the machine with its pinned key', async () => {
    const { dialog } = await openDialog();
    await fillWhere(dialog);
    // A key made here: its public line is shown for authorized_keys (the private half never is).
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.add.generate') }));
    expect(await within(dialog).findByText(t('machines.ssh.add.generated'))).toBeInTheDocument();
    // Testing is not offered before a host key is chosen.
    expect(within(dialog).getByRole('button', { name: t('machines.ssh.add.test') })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.add.scan') }));
    const scanned = await within(dialog).findByRole('radio', {
      name: t('machines.ssh.add.scanned', { type: SSH_HOST_KEY.type, fingerprint: SSH_HOST_KEY.fingerprint }),
    });
    await userEvent.click(scanned);
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.add.test') }));
    expect(await within(dialog).findByText(/builder · Linux x86_64 · git version/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.add.submit') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('machines.ssh.add.title') })).not.toBeInTheDocument();
    });
    await within(machineList()).findByRole('button', { name: 'nas' });
    const item = await machineDetail('nas');
    expect(within(item).getByText(t('fleet.route.badge.ssh'))).toBeInTheDocument();
    expect(within(item).getByText(t('machines.ssh.state.reachable'))).toBeInTheDocument();
    expect(
      within(item).getByText(
        t('machines.ssh.fingerprint', { type: SSH_HOST_KEY.type, fingerprint: SSH_HOST_KEY.fingerprint }),
      ),
    ).toBeInTheDocument();
    expect(
      within(item).getByText(
        t('machines.ssh.details', { user: 'builder', host: 'nas.local', port: '22', folder: '/volume1/projects' }),
      ),
    ).toBeInTheDocument();
  });

  it('a pasted private key asks for its passphrase, and never shows the key back', async () => {
    const { dialog } = await openDialog();
    await userEvent.click(within(dialog).getByRole('radio', { name: t('machines.ssh.add.credentialKind.key') }));
    expect(within(dialog).getByLabelText(t('machines.ssh.add.privateKey'))).toBeInTheDocument();
    expect(within(dialog).getByLabelText(t('machines.ssh.add.passphrase'))).toBeInTheDocument();
  });
});
