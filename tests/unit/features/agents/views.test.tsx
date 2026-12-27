/**
 * The agents modules against the in-process MockBackend (every switch pinned on), each placed on the Agents page:
 * tabs keep the view in `?view=`; a run starts, finishes in the background and notifies; a prompt is saved; the Memory view is
 * the shared notes list; a tool's permission is saved; a connector is added and authorized through the backend's page.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { renderAgents } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    agents: {
      runs: true,
      assistants: true,
      spaces: true,
      knowledge: true,
      prompts: true,
      memory: true,
      connectors: true,
      tools: true,
    },
  }),
);

describe('agents views', () => {
  it('switches views in place and keeps the view in the URL', async () => {
    const user = userEvent.setup();
    const { router } = renderAgents();
    const tabs = await screen.findByRole('tablist', { name: t('agents.viewsLabel') });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual([
      t('agents.views.runs'),
      t('agents.views.assistants'),
      t('agents.views.prompts'),
      t('agents.views.tools'),
      t('agents.views.connectors'),
      t('agents.views.spaces'),
      t('agents.views.knowledge'),
      t('agents.views.memory'),
    ]);
    await user.click(within(tabs).getByRole('tab', { name: t('agents.views.memory') }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('?view=memory');
    });
    expect(await screen.findByRole('region', { name: t('memory.notes.region.all') })).toBeVisible();
  });

  it('starts a run that finishes in the background and adds a notification', async () => {
    const user = userEvent.setup();
    const { handle } = renderAgents();
    await screen.findByRole('region', { name: t('agents.runs.regionLabel') });
    await user.click(screen.getByRole('button', { name: t('agents.runs.newRun') }));
    const dialog = await screen.findByRole('dialog', { name: t('agents.runs.dialog.title') });
    // Validated on submit.
    await user.click(within(dialog).getByRole('button', { name: t('agents.runs.dialog.submit') }));
    expect(await within(dialog).findAllByText(t('agents.runs.dialog.promptRequired'))).not.toHaveLength(0);
    await user.type(
      within(dialog).getByRole('textbox', {
        name: new RegExp(t('agents.runs.dialog.promptLabel').replace('?', '\\?')),
      }),
      'Summarise the launch feedback',
    );
    await user.click(within(dialog).getByRole('button', { name: t('agents.runs.dialog.submit') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('agents.runs.dialog.title') })).toBeNull();
    });
    expect(await screen.findByRole('heading', { name: 'Summarise the launch feedback' })).toBeVisible();
    // The run walks its steps with no latency; the list follows it until it is done.
    await waitFor(
      async () => {
        const { runs } = await handle.client.listAgentRuns();
        expect(runs[0]?.status).toBe('succeeded');
      },
      { timeout: 5_000 },
    );
    const { data } = await handle.client.listNotifications({ limit: 30 });
    expect(data.at(-1)?.title).toContain('Summarise the launch feedback');
    expect(data.at(-1)?.conversationId).toBeDefined();
  });

  it('a project’s knowledge base counts the files its index holds, never transfer documents', async () => {
    renderAgents('?view=knowledge');
    const list = await screen.findByRole('list', { name: t('agents.knowledge.listLabel') });
    const card = within(list)
      .getAllByRole('listitem')
      .find((item) => item.textContent.includes('Sample project (code)'));
    expect(card).toBeDefined();
    // 1,231 files indexed (the sample index); no "0 documents" beside it: it has no uploads.
    expect(card).toHaveTextContent(t('agents.knowledge.indexedFiles.other', { count: '1,231' }));
    expect(card).not.toHaveTextContent(t('agents.knowledge.documentCount.other', { count: '0' }));
  });

  it('saves a new prompt and lists it first', async () => {
    const user = userEvent.setup();
    renderAgents('?view=prompts');
    await screen.findByRole('region', { name: t('agents.prompts.regionLabel') });
    await user.click(screen.getByRole('button', { name: t('agents.prompts.newPrompt') }));
    const dialog = await screen.findByRole('dialog', { name: t('agents.prompts.dialog.createTitle') });
    await user.type(
      within(dialog).getByRole('textbox', { name: new RegExp(t('agents.prompts.dialog.titleLabel')) }),
      'Weekly recap',
    );
    await user.type(
      within(dialog).getByRole('textbox', { name: new RegExp(t('agents.prompts.dialog.bodyLabel')) }),
      'Recap this week.',
    );
    await user.click(within(dialog).getByRole('button', { name: t('agents.prompts.dialog.create') }));
    const list = await screen.findByRole('list', { name: t('agents.prompts.listLabel') });
    await waitFor(() => {
      expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('Weekly recap');
    });
  });

  it('the Memory view lists the shared notes, never the legacy /v1/memories list (shakeout item 5)', async () => {
    const { handle } = renderAgents('?view=memory');
    const legacy = vi.spyOn(handle.client, 'listMemories');
    const region = await screen.findByRole('region', { name: t('memory.notes.region.all') });
    expect(await within(region).findByText('Prefers short answers with the command first.')).toBeVisible();
    expect(legacy).not.toHaveBeenCalled();
  });

  it('saves a tool’s permission', async () => {
    const user = userEvent.setup();
    const { handle } = renderAgents('?view=tools');
    await screen.findByRole('region', { name: t('agents.tools.regionLabel') });
    const control = await screen.findByRole('group', {
      name: t('ui.toolPermission.permissionFor', { tool: 'Image generation' }),
    });
    await user.click(within(control).getByRole('button', { name: t('ui.permission.deny') }));
    await waitFor(async () => {
      const { tools } = await handle.client.listTools();
      expect(tools.find((tool) => tool.id === 'tool-image')?.permission).toBe('deny');
    });
  });

  it('adds a connector, which waits for sign-in and connects after authorizing', async () => {
    const user = userEvent.setup();
    const { handle } = renderAgents('?view=connectors');
    await screen.findByRole('region', { name: t('agents.connectors.regionLabel') });
    await user.click(screen.getByRole('button', { name: t('agents.connectors.newConnector') }));
    const dialog = await screen.findByRole('dialog', { name: t('agents.connectors.dialog.title') });
    await user.type(within(dialog).getByRole('textbox', { name: new RegExp(t('agents.common.nameLabel')) }), 'Docs');
    await user.type(
      within(dialog).getByRole('textbox', { name: new RegExp(t('agents.connectors.dialog.urlLabel')) }),
      'http://insecure.example.com',
    );
    await user.click(within(dialog).getByRole('button', { name: t('agents.connectors.dialog.create') }));
    expect(await within(dialog).findAllByText(t('agents.connectors.dialog.urlInvalid'))).not.toHaveLength(0);
    const url = within(dialog).getByRole('textbox', { name: new RegExp(t('agents.connectors.dialog.urlLabel')) });
    await user.clear(url);
    await user.type(url, 'https://docs.example.com/mcp');
    await user.click(within(dialog).getByRole('button', { name: t('agents.connectors.dialog.create') }));
    // The new connector's sheet opens: it needs sign-in.
    const sheet = await screen.findByRole('dialog', { name: 'Docs' });
    expect(await within(sheet).findByText(t('agents.connectors.status.needs_auth'))).toBeVisible();
    await user.click(within(sheet).getByRole('button', { name: t('agents.connectors.connect') }));
    // (With no latency the mock's sign-in completes at once; the e2e spec sees the sign-in link.)
    await waitFor(
      async () => {
        const { connectors } = await handle.client.listConnectors();
        expect(connectors.find((connector) => connector.name === 'Docs')?.status).toBe('connected');
      },
      { timeout: 5_000 },
    );
  });
});
