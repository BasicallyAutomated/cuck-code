/**
 * Settings › Hub connection (L.19), over the mock backend: the four states of each paired AutoHUB's link (accounts
 * phase 4b: the section lists every hub from GET /v1/app-links and changes each by its id). None paired shows the
 * pairing form (a wrong code is refused, the mock's code pairs and lists the hub); connected names the hub and lists
 * what it can reach, and a project can be hidden; a hub connecting or unreachable says so on its card (unreachable
 * with what is wrong); unlinking a hub asks first, naming it, and leaves the other.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { AppLinkSection } from '../../../src/app/app-link/AppLinkSection.tsx';
import { t } from '../../../src/copy/index.ts';
import {
  CONNECTED_APP_LINK,
  CONNECTING_APP_LINK,
  MOCK_APP_LINK_CODE,
  SECOND_APP_LINK,
  UNREACHABLE_APP_LINK,
} from '../../../src/mocks/app-link.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function api(scenario: MockScenario = { global: 'populated', endpoints: {} }) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  return handle;
}

function show(handle: ApiClientHandle) {
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <AppLinkSection />
    </TestProviders>,
  );
}

/** A hub's card: the list item its heading names. */
const card = (name: string): HTMLElement => {
  const item = screen.getByRole('heading', { name }).closest('li');
  if (item === null) throw new Error(`no card for ${name}`);
  return item;
};

describe('Settings › Hub connection', () => {
  it('none paired (listAppLinks: empty): the pairing form; a wrong code is refused, the right one pairs and lists the hub', async () => {
    const handle = api({ global: null, endpoints: { listAppLinks: { variant: 'empty' } } });
    const pair = vi.spyOn(handle.client, 'pairAppLink');
    show(handle);
    expect(await screen.findByText(t('appLink.state.unlinked'))).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(t('appLink.pair.hubUrl'), { exact: false }), 'https://hub.example.com');
    await userEvent.type(screen.getByLabelText(t('appLink.pair.code'), { exact: false }), 'WRONG-0000');
    await userEvent.click(screen.getByRole('button', { name: t('appLink.pair.submit') }));
    expect(await screen.findByText(t('appLink.pair.failed'))).toBeInTheDocument();
    const code = screen.getByLabelText(t('appLink.pair.code'), { exact: false });
    await userEvent.clear(code);
    await userEvent.type(code, MOCK_APP_LINK_CODE);
    await userEvent.click(screen.getByRole('button', { name: t('appLink.pair.submit') }));
    expect(await screen.findByText(t('appLink.linked.hub', { hub: 'Northwind Hub' }))).toBeInTheDocument();
    expect(screen.getByText(t('appLink.state.connected'))).toBeInTheDocument();
    // Listed as its own card, the only one.
    const hubs = screen.getByRole('list', { name: t('appLink.hubs.title') });
    expect(
      within(hubs)
        .getAllByRole('listitem')
        .filter((item) => item.parentElement === hubs),
    ).toHaveLength(1);
    expect(within(card('Northwind Hub')).getByText(t('appLink.state.connected'))).toBeInTheDocument();
    expect(pair).toHaveBeenLastCalledWith({ hubUrl: 'https://hub.example.com', code: MOCK_APP_LINK_CODE });
  });

  it('connected: names the hub, lists what it can reach, and a project can be hidden', async () => {
    const handle = api();
    const set = vi.spyOn(handle.client, 'setAppLinkProject');
    show(handle);
    expect(await screen.findByText(t('appLink.linked.hub', { hub: 'Northwind Hub' }))).toBeInTheDocument();
    expect(screen.getByText(t('appLink.linked.secrets'))).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: t('appLink.projects.title') });
    const switches = within(list).getAllByRole('switch');
    expect(
      switches.map((entry) => entry.getAttribute('aria-checked') ?? String((entry as HTMLInputElement).checked)),
    ).toEqual(['true', 'true', 'false']);
    await userEvent.click(switches[0] as HTMLElement);
    await waitFor(() => {
      expect(set).toHaveBeenCalledWith('proj-tiny-math', { visible: false });
    });
    await waitFor(() => {
      const first = within(list).getAllByRole('switch')[0];
      expect(first?.getAttribute('aria-checked') ?? String((first as HTMLInputElement).checked)).toBe('false');
    });
  });

  it('a hub connecting or unreachable says so on its card; unreachable says what is wrong', async () => {
    const connecting = api();
    vi.spyOn(connecting.client, 'listAppLinks').mockResolvedValue({ links: [CONNECTING_APP_LINK] });
    show(connecting);
    expect(await screen.findByText(t('appLink.state.connecting'))).toBeInTheDocument();
    expect(within(card('Northwind Hub')).getByText(t('appLink.state.connecting'))).toBeInTheDocument();
    cleanup();
    // The primary connected, a second hub unreachable: each card says its own.
    const other = { ...UNREACHABLE_APP_LINK, linkId: SECOND_APP_LINK.linkId, hub: SECOND_APP_LINK.hub };
    const unreachable = api();
    vi.spyOn(unreachable.client, 'listAppLinks').mockResolvedValue({ links: [CONNECTED_APP_LINK, other] });
    show(unreachable);
    expect(await screen.findByText(t('appLink.state.unreachable'))).toBeInTheDocument();
    const harbor = within(card('Harbor Works Hub'));
    expect(harbor.getByText(t('appLink.state.unreachable'))).toBeInTheDocument();
    expect(harbor.getByText(t('appLink.problem.network'))).toBeInTheDocument();
    expect(harbor.getByText(t('appLink.linked.pending.other', { count: 7 }))).toBeInTheDocument();
    // P.6/P.7: handed-off work waiting to be reported, and what the hub already has; nothing running, so no line.
    expect(harbor.getByText(t('appLink.linked.work.reporting.other', { count: 2 }))).toBeInTheDocument();
    expect(harbor.getByText(t('appLink.linked.work.reported.other', { count: 4 }))).toBeInTheDocument();
    expect(harbor.queryByText(t('appLink.linked.work.running.one', { count: 0 }))).toBeNull();
    expect(harbor.queryByText(t('appLink.linked.work.running.one', { count: 1 }))).toBeNull();
    // The connected primary says neither.
    const northwind = within(card('Northwind Hub'));
    expect(northwind.getByText(t('appLink.state.connected'))).toBeInTheDocument();
    expect(northwind.queryByText(t('appLink.state.unreachable'))).toBeNull();
    expect(northwind.queryByText(t('appLink.problem.network'))).toBeNull();
    expect(screen.getAllByText(t('appLink.problem.network'))).toHaveLength(1);
  });

  it('unlinking a hub asks first, naming it, unlinks it by its id and leaves the other; the last one gone, the pairing form is back', async () => {
    const handle = api();
    const unlink = vi.spyOn(handle.client, 'unlinkAppLinkById');
    const unlinkSingle = vi.spyOn(handle.client, 'unlinkApp');
    show(handle);
    const northwind = await screen.findByRole('heading', { name: 'Northwind Hub' });
    expect(await screen.findByRole('heading', { name: 'Harbor Works Hub' })).toBeInTheDocument();
    await userEvent.click(within(card('Northwind Hub')).getByRole('button', { name: t('appLink.linked.unlink') }));
    let dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(t('appLink.unlinkConfirm.title', { hub: 'Northwind Hub' }))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('appLink.unlinkConfirm.cancel') }));
    expect(unlink).not.toHaveBeenCalled();
    await userEvent.click(within(card('Northwind Hub')).getByRole('button', { name: t('appLink.linked.unlink') }));
    dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(t('appLink.unlinkConfirm.title', { hub: 'Northwind Hub' }))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('appLink.unlinkConfirm.confirm') }));
    await waitFor(() => {
      expect(northwind).not.toBeInTheDocument();
    });
    expect(unlink).toHaveBeenCalledTimes(1);
    expect(unlink).toHaveBeenCalledWith(CONNECTED_APP_LINK.linkId);
    // The other hub stays, still linked: no pairing form.
    expect(screen.getByRole('heading', { name: 'Harbor Works Hub' })).toBeInTheDocument();
    expect(screen.queryByText(t('appLink.state.unlinked'))).toBeNull();
    // Unlinking the last one asks too (naming it), then goes back to the pairing form.
    await userEvent.click(within(card('Harbor Works Hub')).getByRole('button', { name: t('appLink.linked.unlink') }));
    dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(t('appLink.unlinkConfirm.title', { hub: 'Harbor Works Hub' }))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('appLink.unlinkConfirm.confirm') }));
    expect(await screen.findByText(t('appLink.state.unlinked'))).toBeInTheDocument();
    expect(unlink).toHaveBeenCalledTimes(2);
    expect(unlink).toHaveBeenLastCalledWith(SECOND_APP_LINK.linkId);
    expect(unlinkSingle).not.toHaveBeenCalled();
  });
});
