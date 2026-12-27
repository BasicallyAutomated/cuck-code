/**
 * The Runs on control's folder picker (L.23) against the in-process mock backend: the paired computer's folders are
 * listed as the folder choices (no folder is typed), the one picked is the one the move sends, and a computer that
 * lists none says so and the move cannot be made. An SSH machine is a choice too: its tools go there (its folder, or
 * one inside it) and its turns stay here. A session that runs here says who answers it: Claude Code as the project's
 * Claude account, or the app's own agent (2026-11-20).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { brand } from '#brand';
import { afterEach, describe, expect, it } from 'vitest';
import type { SetCodeSessionRunsOnRequest } from '../../../../api/contract/index.ts';
import { createInProcessApiClient } from '../../../../api/index.ts';
import { t } from '../../../../copy/index.ts';
import { SAMPLE_SESSION_ID } from '../../../../mocks/code.mock.ts';
import type { MockScenario } from '../../../../mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../../../../tests/unit/shell/harness.tsx';
import { RunsOnControl } from './RunsOn.tsx';

afterEach(() => {
  cleanup();
});

const COMMAND =
  (brand.app as { readonly name: string; readonly cli?: { readonly command: string } }).cli?.command ?? 'cuck';
// A session the mock backend holds: it answers 404 for an unknown one (0ae1cdf6).
const SESSION = SAMPLE_SESSION_ID;

function renderWith(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const sent: SetCodeSessionRunsOnRequest[] = [];
  const api = {
    ...handle.client,
    setCodeSessionRunsOn: (...args: Parameters<typeof handle.client.setCodeSessionRunsOn>) => {
      sent.push(args[1]);
      return handle.client.setCodeSessionRunsOn(...args);
    },
  };
  render(
    <TestProviders services={createTestServices({ api, apiHandle: handle })}>
      <RunsOnControl sessionId={SESSION} running={false} />
    </TestProviders>,
  );
  return { sent };
}

async function openMove() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: t('code.agent.runsOn.move') }));
  const dialog = await screen.findByRole('dialog');
  return { user, dialog };
}

describe('the Runs on folder picker', () => {
  it('lists the paired computer’s folders, and moves the session to the one picked', async () => {
    const { sent } = renderWith({ global: 'populated', endpoints: {} });
    const { user, dialog } = await openMove();
    const folder = await within(dialog).findByRole('combobox', { name: new RegExp(t('code.agent.runsOn.folder')) });
    const options = within(folder)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(options).toEqual(['/home/me/projects', '/home/me/projects/site']);
    // Nothing to type: the folder is a choice.
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    expect((folder as HTMLSelectElement).value).toBe('/home/me/projects/site');
    await user.selectOptions(folder, '/home/me/projects');
    await user.click(within(dialog).getByRole('button', { name: t('code.agent.runsOn.save') }));
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.peer).toEqual({ instance: 'inst-bravo-0001', engine: 'claude-code', folder: '/home/me/projects' });
  });

  it('says so when the computer lists no folders, and the move cannot be made', async () => {
    const { sent } = renderWith({
      global: 'populated',
      endpoints: { getCodeSessionPeerFolders: { variant: 'empty' } },
    });
    const { dialog } = await openMove();
    expect(await within(dialog).findByText(t('code.agent.runsOn.noFolders'))).toBeTruthy();
    expect(within(dialog).queryByRole('combobox', { name: new RegExp(t('code.agent.runsOn.folder')) })).toBeNull();
    const save = within(dialog).getByRole('button', { name: t('code.agent.runsOn.save') });
    await waitFor(() => {
      expect((save as HTMLButtonElement).disabled).toBe(true);
    });
    expect(sent).toEqual([]);
  });
});

describe('the Runs on SSH machine choice', () => {
  it('puts the session’s tools on an SSH machine, in a folder inside its own', async () => {
    const { sent } = renderWith({ global: 'populated', endpoints: {} });
    const { user, dialog } = await openMove();
    const computer = within(dialog).getByRole('combobox', { name: t('code.agent.runsOn.instance') });
    await user.selectOptions(computer, 'machine:ssh-2b9e4c1a-7d3f-4e8a-9b6c-0f1e2d3c4b5a');
    const folder = within(dialog).getByRole('textbox', { name: t('code.agent.runsOn.machineFolder') });
    // No peer engine to pick for a machine (the control: a peer asks for one).
    expect(within(dialog).queryByRole('combobox', { name: t('code.agent.runsOn.engine') })).toBeNull();
    await user.type(folder, '/volume1/projects/site');
    await user.click(within(dialog).getByRole('button', { name: t('code.agent.runsOn.save') }));
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]).toEqual({
      peer: null,
      machine: { machineId: 'ssh-2b9e4c1a-7d3f-4e8a-9b6c-0f1e2d3c4b5a', folder: '/volume1/projects/site' },
    });
    // The header says so at once (its query is keyed by `running` too: the move once wrote another entry, and the
    // header kept saying "This computer" until the next fetch; found by the walk against a real sshd).
    const onMachine = t('code.agent.runsOn.machine', { name: '@@' }).split('@@')[1] ?? '';
    expect(await screen.findByText((text) => text.endsWith(onMachine))).toBeTruthy();
    expect(screen.queryByText(t('code.agent.runsOn.here'))).toBeNull();
  });

  it('a session that runs here says it runs on Claude Code as the project’s Claude account', async () => {
    renderWith({ global: 'populated', endpoints: { getCodeSessionRunsOn: { variant: 'empty' } } });
    expect(
      await screen.findByText(t('code.agent.runsOn.claudeCode', { account: 'Precision Max' })),
    ).toBeInTheDocument();
    expect(screen.queryByText(t('code.agent.runsOn.agent'))).toBeNull();
  });

  it('a session that ran on Claude Code offers Continue in terminal with the exact command (2026-11-20)', async () => {
    renderWith({ global: 'populated', endpoints: { getCodeSessionRunsOn: { variant: 'empty' } } });
    const user = userEvent.setup();
    expect(
      await screen.findByText(t('code.agent.runsOn.claudeSide.started.app', { account: 'Precision Max' })),
    ).toBeInTheDocument();
    expect(screen.queryByText(`${COMMAND} claude --resume ${SESSION}`)).toBeNull();
    await user.click(screen.getByRole('button', { name: t('code.agent.runsOn.claudeSide.continueInTerminal') }));
    expect(await screen.findByText(`${COMMAND} claude --resume ${SESSION}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('code.agent.runsOn.claudeSide.copyCommand') })).toBeInTheDocument();
  });

  it('a session that never ran on Claude Code shows no Claude Code side', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    await screen.findByText(t('code.agent.runsOn.label'));
    expect(screen.queryByRole('button', { name: t('code.agent.runsOn.claudeSide.continueInTerminal') })).toBeNull();
  });
});
