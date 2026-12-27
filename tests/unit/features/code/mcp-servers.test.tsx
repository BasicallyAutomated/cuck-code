/**
 * MCP servers' screens (A5.3) against the in-process MockBackend: Settings › MCP servers and the Code tab's MCP panel,
 * each in its four states; the allowlist switch only on hub and organisation entries; adding an entry checks its name
 * and its program first; a project turns on an allowed server, cannot turn on one it may not use, and lists its
 * .mcp.json suggestion as not connected. A remote server's card shows its sign-in (state, whose, which projects use it,
 * Reconnect / Disconnect), and its secrets dialog lists names as "Set" and never a value (D9, D10).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ProjectServers } from '../../../../src/features/code/views/mcp-servers/ProjectPanel.tsx';
import { Component as SettingsSection } from '../../../../src/features/code/views/mcp-servers/SettingsSection.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { MCP_FILES, MCP_NOTES, MCP_TRACKER } from '../../../../src/mocks/mcp-servers.mock.ts';
import type { GlobalState } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderIn(state: GlobalState, node: ReactNode) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: state, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(<TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>{node}</TestProviders>);
}

async function stateRegion(name: string): Promise<HTMLElement> {
  const regions = await screen.findAllByRole('region', { name });
  const view = regions.find((element) => element.hasAttribute('aria-busy'));
  if (view === undefined) throw new Error('no state region');
  return view;
}

const VIEWS = [
  {
    name: 'settings',
    node: () => <SettingsSection />,
    region: 'mcpServers.settings.regionLabel',
    error: 'mcpServers.settings.errorTitle',
    empty: 'mcpServers.settings.empty.title',
  },
  {
    name: 'project',
    node: () => <ProjectServers projectId={SAMPLE_PROJECT_ID} />,
    region: 'mcpServers.project.regionLabel',
    error: 'mcpServers.project.errorTitle',
    empty: 'mcpServers.project.empty.title',
  },
] as const;

describe('MCP servers screens: four states', () => {
  for (const view of VIEWS) {
    it(`${view.name}: loading is a busy named region`, async () => {
      renderIn('loading', view.node());
      expect(await stateRegion(t(view.region))).toHaveAttribute('aria-busy', 'true');
    });
    it(`${view.name}: error shows its title and a retry`, async () => {
      renderIn('error', view.node());
      const alert = await within(await stateRegion(t(view.region))).findByRole('alert');
      expect(alert).toHaveTextContent(t(view.error));
      expect(within(alert).getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
    });
    it(`${view.name}: empty shows its empty state`, async () => {
      renderIn('empty', view.node());
      const region = await stateRegion(t(view.region));
      await waitFor(() => {
        expect(region).toHaveAttribute('aria-busy', 'false');
      });
      expect(within(region).getByText(t(view.empty))).toBeInTheDocument();
    });
  }
});

describe('Settings › MCP servers', () => {
  it('lists each level; the allowlist switch is on hub and organisation entries only, and it saves', async () => {
    renderIn('populated', <SettingsSection />);
    for (const entry of [MCP_FILES, MCP_TRACKER, MCP_NOTES])
      expect(await screen.findByText(entry.title)).toBeInTheDocument();
    const switches = screen.getAllByRole('switch', { name: t('mcpServers.settings.allowed') });
    expect(switches).toHaveLength(2);
    expect(switches.every((element) => element.getAttribute('aria-checked') === 'true')).toBe(true);
    const user = userEvent.setup();
    await user.click(switches[1] as HTMLElement);
    await waitFor(() => {
      expect(
        screen.getAllByRole('switch', { name: t('mcpServers.settings.allowed') })[1]?.getAttribute('aria-checked'),
      ).toBe('false');
    });
  });

  it('adding an entry checks the name and the program first, then adds it', async () => {
    renderIn('populated', <SettingsSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('mcpServers.settings.add') }));
    const dialog = await screen.findByRole('dialog', { name: t('mcpServers.dialog.title') });
    const submit = within(dialog).getByRole('button', { name: t('mcpServers.dialog.submit') });
    await user.click(submit);
    expect((await within(dialog).findAllByText(t('mcpServers.dialog.nameInvalid'))).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText(t('mcpServers.dialog.commandRequired')).length).toBeGreaterThan(0);
    await user.type(within(dialog).getByRole('textbox', { name: new RegExp(t('mcpServers.dialog.name')) }), 'docs');
    await user.type(
      within(dialog).getByRole('textbox', { name: new RegExp(t('mcpServers.dialog.titleField')) }),
      'Docs',
    );
    await user.type(within(dialog).getByRole('textbox', { name: new RegExp(t('mcpServers.dialog.command')) }), 'node');
    await user.click(submit);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(await screen.findByText('Docs')).toBeInTheDocument();
  });
});

describe('the Code tab’s MCP panel', () => {
  it('turns on an allowed server; one it may not use cannot be turned on; the .mcp.json suggestion is not connected', async () => {
    renderIn('populated', <ProjectServers projectId={SAMPLE_PROJECT_ID} />);
    expect(await screen.findByText(MCP_TRACKER.title)).toBeInTheDocument();
    const switches = screen.getAllByRole('switch', { name: t('mcpServers.project.enabled') });
    expect(switches).toHaveLength(3);
    const [files, tracker, notes] = switches as [HTMLElement, HTMLElement, HTMLElement];
    expect(files).toHaveAttribute('aria-checked', 'true');
    expect(notes).toBeDisabled();
    expect(screen.getByText(t('mcpServers.project.blocked.not-this-level'))).toBeInTheDocument();
    expect(screen.getByText('browser')).toBeInTheDocument();
    expect(screen.getByText(t('mcpServers.project.notRegistered'))).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(tracker);
    await waitFor(() => {
      expect(screen.getAllByRole('switch', { name: t('mcpServers.project.enabled') })[1]).toHaveAttribute(
        'aria-checked',
        'true',
      );
    });
  });
});

describe('secrets and sign-in (D9, D10)', () => {
  it('a remote server’s card shows its sign-in; its secrets dialog lists names only', async () => {
    renderIn('populated', <SettingsSection />);
    const card = await screen.findByRole('group', { name: t('mcpServers.dataName', { name: MCP_TRACKER.title }) });
    expect(await within(card).findByText(t('mcpServers.connection.status.connected'))).toBeInTheDocument();
    expect(within(card).getByText(t('mcpServers.connection.owner.org'))).toBeInTheDocument();
    expect(within(card).getByText(t('mcpServers.connection.usedBy', { names: 'tiny-math' }))).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: t('mcpServers.connection.reconnect') })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: t('mcpServers.connection.disconnect') })).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(within(card).getByRole('button', { name: t('mcpServers.credentials.open') }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('TRACKER_WORKSPACE')).toBeInTheDocument();
    expect(within(dialog).getByText(t('mcpServers.credentials.set'))).toBeInTheDocument();
    expect(within(dialog).getByLabelText(new RegExp(t('mcpServers.credentials.newValue')))).toHaveValue('');
  });
});
