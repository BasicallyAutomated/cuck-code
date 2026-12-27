/**
 * Pinning an SSH machine's new host key (docs/architecture/ssh-machines.md › Transport) when the machine was rebuilt:
 * the re-pin's test finds the folder gone (`ssh_no_folder`), so the card asks to create it there (or for another
 * folder) and pins then, instead of a toast that says "this changed somewhere else". Any other failed test shows its
 * own sentence (the control: never the generic conflict one). Against a fake API: the scan and the change only.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiRequestError } from '../../../../src/api/client.ts';
import type { ApiErrorCode, MachineEntry, UpdateSshMachineRequest } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SshDetails } from '../../../../src/features/fleet/machines/SshDetails.tsx';
import { SSH_NAS } from '../../../../src/mocks/machines.mock.ts';
import { createFakeApi, createTestServices, TestProviders } from '../../shell/harness.tsx';

const PRESENTED = {
  type: 'ssh-ed25519',
  fingerprint: 'SHA256:rebuiltrebuiltrebuiltrebuiltrebuiltrebuilt0',
  line: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIC',
} as const;

const base = SSH_NAS.ssh;
if (base === undefined) throw new Error('SSH_NAS has no ssh view');
const SSH = {
  ...base,
  state: 'host_key_changed',
  problem: 'host_key_changed',
  presentedFingerprint: PRESENTED.fingerprint,
} as const;
const MACHINE: MachineEntry = { ...SSH_NAS, online: false, ssh: SSH };

afterEach(() => {
  cleanup();
});

const refusal = (code: ApiErrorCode) =>
  new ApiRequestError({ code, message: `refused: ${code}`, retryable: false, requestId: 'req-test' });

/** Renders the card's SSH part; `answer` decides each change (the bodies are kept, in order). */
function renderCard(answer: (body: UpdateSshMachineRequest) => Promise<MachineEntry>) {
  const changes: UpdateSshMachineRequest[] = [];
  const api = createFakeApi({
    scanSshMachineKeys: () => Promise.resolve({ keys: [PRESENTED] }),
    updateSshMachine: (_machineId, body) => {
      changes.push(body);
      return answer(body);
    },
  });
  render(
    <TestProviders services={createTestServices({ api })}>
      <SshDetails machine={MACHINE} ssh={SSH} />
    </TestProviders>,
  );
  return { changes };
}

async function pressRepin() {
  await userEvent.click(screen.getByRole('button', { name: t('machines.ssh.repin') }));
  const confirm = await screen.findByRole('alertdialog', { name: t('machines.ssh.repinTitle') });
  await userEvent.click(within(confirm).getByRole('button', { name: t('machines.ssh.repin') }));
}

describe('pinning the new key of a rebuilt machine', () => {
  it('a missing folder asks to create it, naming it, and creating it pins the key', async () => {
    const { changes } = renderCard((body) =>
      body.createFolder === true ? Promise.resolve(SSH_NAS) : Promise.reject(refusal('ssh_no_folder')),
    );
    await pressRepin();
    const dialog = await screen.findByRole('dialog', { name: t('machines.ssh.noFolder.title') });
    expect(
      within(dialog).getByText(t('machines.ssh.noFolder.description', { folder: SSH.folder, user: SSH.username })),
    ).toBeInTheDocument();
    // Not the toast that blamed "somewhere else" (nor any failure toast).
    expect(screen.queryByText(t('errors.code.conflict'))).not.toBeInTheDocument();
    expect(screen.queryByText(t('machines.ssh.repinFailed'))).not.toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: t('machines.ssh.noFolder.folder') })).toHaveValue(SSH.folder);
    expect(within(dialog).getByRole('checkbox', { name: t('machines.ssh.noFolder.create') })).toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.noFolder.submit') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('machines.ssh.noFolder.title') })).not.toBeInTheDocument();
    });
    expect(changes).toEqual([{ hostKey: PRESENTED.line }, { hostKey: PRESENTED.line, createFolder: true }]);
  });

  it('a folder still missing says so; another folder is pinned with the key', async () => {
    const { changes } = renderCard((body) =>
      body.folder === '/srv/projects' ? Promise.resolve(SSH_NAS) : Promise.reject(refusal('ssh_no_folder')),
    );
    await pressRepin();
    const dialog = await screen.findByRole('dialog', { name: t('machines.ssh.noFolder.title') });
    await userEvent.click(within(dialog).getByRole('checkbox', { name: t('machines.ssh.noFolder.create') }));
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.noFolder.submit') }));
    expect(
      (await within(dialog).findAllByText(t('machines.ssh.noFolder.stillMissing', { folder: SSH.folder }))).length,
    ).toBeGreaterThan(0);
    const field = within(dialog).getByRole('textbox', { name: t('machines.ssh.noFolder.folder') });
    await userEvent.clear(field);
    await userEvent.type(field, '/srv/projects');
    await userEvent.click(within(dialog).getByRole('button', { name: t('machines.ssh.noFolder.submit') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('machines.ssh.noFolder.title') })).not.toBeInTheDocument();
    });
    expect(changes.at(-1)).toEqual({ hostKey: PRESENTED.line, folder: '/srv/projects' });
  });

  it('any other failed test shows its own sentence, not "this changed somewhere else"', async () => {
    renderCard(() => Promise.reject(refusal('ssh_auth_failed')));
    await pressRepin();
    expect(await screen.findByText(t('errors.code.ssh_auth_failed'))).toBeInTheDocument();
    expect(screen.getByText(t('machines.ssh.repinFailed'))).toBeInTheDocument();
    expect(screen.queryByText(t('errors.code.conflict'))).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: t('machines.ssh.noFolder.title') })).not.toBeInTheDocument();
  });
});
