/**
 * Accounts phase 4 walk, Settings › Hub connection's cards (src/app/app-link/AppLinkSection.tsx) over the mock backend:
 *  - the last contact is a time ago ("just now", "2 minutes ago"), its exact time on hover (title), the date past a
 *    week; the facts are led by their icons with no separators, so a wrapped line never ends on a "·";
 *  - turning one hub's "Open this app inside" says "Applying…" while the change is on its way and while the link
 *    reconnects for it (the engine answers `connecting`), never "Reconnecting…"; heard from again, it is Connected; a
 *    hub reconnecting on its own still says "Reconnecting…";
 *  - "Pair another AutoHUB" says a hub already paired once, beside its address; the error summary only points there.
 * Plus src/app/shell/format.ts › formatTimeAgo itself.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppLinkStatus } from '../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { AppLinkSection } from '../../../src/app/app-link/AppLinkSection.tsx';
import { APP_LINKS_QUERY_KEY } from '../../../src/app/app-link/use-app-link.ts';
import { formatDate, formatDateTime, formatTimeAgo } from '../../../src/app/shell/index.ts';
import { t } from '../../../src/copy/index.ts';
import { CONNECTED_APP_LINK, MOCK_APP_LINK_CODE, SECOND_APP_LINK } from '../../../src/mocks/app-link.mock.ts';
import { createTestQueryClient, createTestServices, TestProviders } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const handle of handles.splice(0)) handle.dispose();
});

function api() {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  return handle;
}

function show(handle: ApiClientHandle) {
  const queryClient = createTestQueryClient();
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle, queryClient })}>
      <AppLinkSection />
    </TestProviders>,
  );
  return queryClient;
}

const NORTHWIND = CONNECTED_APP_LINK.hub?.name ?? '';
const HARBOR = SECOND_APP_LINK.hub?.name ?? '';
const card = (name: string) => within(screen.getByRole('listitem', { name }));
const facts = (name: string) => card(name).getByRole('list', { name: t('appLink.hubs.facts', { hub: name }) });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const JUST_NOW = t('appLink.linked.justNow');

describe('formatTimeAgo', () => {
  const now = Date.UTC(2026, 11, 6, 12, 0, 0);
  const at = (ms: number) => new Date(now - ms).toISOString();
  it('just now under a minute, then minutes, hours, days, and the date past a week', () => {
    expect(formatTimeAgo(at(10_000), JUST_NOW, now)).toBe(JUST_NOW);
    expect(formatTimeAgo(at(-5_000), JUST_NOW, now)).toBe(JUST_NOW);
    expect(formatTimeAgo(at(2 * 60_000 + 30_000), JUST_NOW, now)).toBe('2 minutes ago');
    expect(formatTimeAgo(at(60_000), JUST_NOW, now)).toBe('1 minute ago');
    expect(formatTimeAgo(at(3 * 3_600_000), JUST_NOW, now)).toBe('3 hours ago');
    expect(formatTimeAgo(at(26 * 3_600_000), JUST_NOW, now)).toBe('yesterday');
    expect(formatTimeAgo(at(4 * 86_400_000), JUST_NOW, now)).toBe('4 days ago');
    expect(formatTimeAgo(at(9 * 86_400_000), JUST_NOW, now)).toBe(formatDate(at(9 * 86_400_000)));
    expect(formatTimeAgo('not a time', JUST_NOW, now)).toBe('not a time');
  });
});

describe('Settings › Hub connection: the cards, after the walk', () => {
  it('the last contact is a time ago with its exact time on hover; old ones keep their date; no separators', async () => {
    const handle = api();
    const recent = ago(2 * 60_000 + 5_000);
    const now = ago(10_000);
    vi.spyOn(handle.client, 'listAppLinks').mockResolvedValue({
      links: [
        { ...CONNECTED_APP_LINK, lastContactAt: recent },
        { ...SECOND_APP_LINK, state: 'connected', lastContactAt: now },
      ],
    });
    show(handle);
    const heard = await screen.findByText(t('appLink.linked.lastContact', { when: '2 minutes ago' }));
    expect(heard).toHaveAttribute('title', formatDateTime(recent));
    expect(facts(NORTHWIND)).toContainElement(heard);
    const justNow = card(HARBOR).getByText(t('appLink.linked.lastContact', { when: JUST_NOW }));
    expect(justNow).toHaveAttribute('title', formatDateTime(now));
    // Each fact its own item, led by its icon: no middle dot anywhere to end a wrapped line.
    for (const name of [NORTHWIND, HARBOR]) {
      const items = within(facts(name)).getAllByRole('listitem');
      expect(items.length).toBeGreaterThan(2);
      for (const item of items) expect(item).not.toHaveTextContent(t('ui.metaLine.separator'));
    }
  });

  it('turning one hub’s switch says "Applying…" while it applies and reconnects for it; then Connected', async () => {
    const handle = api();
    const heard = ago(30_000);
    const northwind: AppLinkStatus = { ...CONNECTED_APP_LINK, lastContactAt: heard };
    const list = vi.spyOn(handle.client, 'listAppLinks').mockResolvedValue({ links: [northwind, SECOND_APP_LINK] });
    let answer: (status: AppLinkStatus) => void = () => undefined;
    const byId = vi.spyOn(handle.client, 'setAppLinkHostedUiById').mockImplementation(
      () =>
        new Promise<AppLinkStatus>((resolve) => {
          answer = resolve;
        }),
    );
    const queryClient = show(handle);
    await screen.findByText(t('appLink.state.connected'));
    await userEvent.click(
      card(NORTHWIND).getByRole('switch', { name: t('appLink.hostedUi.label', { hub: NORTHWIND }) }),
    );

    // On its way: applying, the connected word gone, Harbor (reconnecting on its own) untouched.
    expect(await card(NORTHWIND).findByText(t('appLink.state.applying'))).toBeInTheDocument();
    expect(card(NORTHWIND).queryByText(t('appLink.state.connected'))).toBeNull();
    expect(card(HARBOR).getByText(t('appLink.state.reconnecting'))).toBeInTheDocument();
    expect(byId).toHaveBeenCalledWith(CONNECTED_APP_LINK.linkId, { enabled: false });

    // The engine answers: the link reconnects so its hub hears it. Still applying, never "Reconnecting…".
    answer({ ...northwind, hostedUi: false, state: 'connecting' });
    await waitFor(() => {
      expect(
        card(NORTHWIND).getByRole('switch', { name: t('appLink.hostedUi.label', { hub: NORTHWIND }) }),
      ).toBeEnabled();
    });
    expect(card(NORTHWIND).getByText(t('appLink.state.applying'))).toBeInTheDocument();
    expect(card(NORTHWIND).queryByText(t('appLink.state.reconnecting'))).toBeNull();

    // Read again, still on its way up (the same contact): applying still.
    list.mockResolvedValue({ links: [{ ...northwind, hostedUi: false, state: 'connecting' }, SECOND_APP_LINK] });
    await queryClient.refetchQueries({ queryKey: APP_LINKS_QUERY_KEY });
    expect(card(NORTHWIND).getByText(t('appLink.state.applying'))).toBeInTheDocument();

    // Heard from again: Connected.
    list.mockResolvedValue({
      links: [{ ...northwind, hostedUi: false, state: 'connected', lastContactAt: ago(1_000) }, SECOND_APP_LINK],
    });
    await queryClient.refetchQueries({ queryKey: APP_LINKS_QUERY_KEY });
    expect(await card(NORTHWIND).findByText(t('appLink.state.connected'))).toBeInTheDocument();
    expect(card(NORTHWIND).queryByText(t('appLink.state.applying'))).toBeNull();

    // A later drop of its own is a reconnect again, not the old change.
    list.mockResolvedValue({
      links: [{ ...northwind, hostedUi: false, state: 'connecting', lastContactAt: ago(500) }, SECOND_APP_LINK],
    });
    await queryClient.refetchQueries({ queryKey: APP_LINKS_QUERY_KEY });
    expect(await card(NORTHWIND).findByText(t('appLink.state.reconnecting'))).toBeInTheDocument();
    expect(card(NORTHWIND).queryByText(t('appLink.state.applying'))).toBeNull();
  });

  it('a hub already reconnecting when switched: Applying… while the change is on its way, then Reconnecting… again', async () => {
    const handle = api();
    let answer: (status: AppLinkStatus) => void = () => undefined;
    vi.spyOn(handle.client, 'setAppLinkHostedUiById').mockImplementation(
      () =>
        new Promise<AppLinkStatus>((resolve) => {
          answer = resolve;
        }),
    );
    show(handle);
    const harborSwitch = await screen.findByRole('switch', { name: t('appLink.hostedUi.label', { hub: HARBOR }) });
    expect(card(HARBOR).getByText(t('appLink.state.reconnecting'))).toBeInTheDocument();
    await userEvent.click(harborSwitch);
    expect(await card(HARBOR).findByText(t('appLink.state.applying'))).toBeInTheDocument();
    answer({ ...SECOND_APP_LINK, hostedUi: true });
    expect(await card(HARBOR).findByText(t('appLink.state.reconnecting'))).toBeInTheDocument();
    expect(card(HARBOR).queryByText(t('appLink.state.applying'))).toBeNull();
  });

  it('a refused switch change is no longer applying: the card says its state again', async () => {
    const handle = api();
    vi.spyOn(handle.client, 'setAppLinkHostedUiById').mockRejectedValue(new Error('no'));
    show(handle);
    await screen.findByText(t('appLink.state.connected'));
    await userEvent.click(
      card(NORTHWIND).getByRole('switch', { name: t('appLink.hostedUi.label', { hub: NORTHWIND }) }),
    );
    await waitFor(() => {
      expect(card(NORTHWIND).getByText(t('appLink.state.connected'))).toBeInTheDocument();
    });
    expect(card(NORTHWIND).queryByText(t('appLink.state.applying'))).toBeNull();
  });

  it('a hub already paired is said once, beside its address; the summary points to the field', async () => {
    show(api());
    await screen.findByRole('list', { name: t('appLink.hubs.title') });
    await userEvent.click(screen.getByRole('button', { name: t('appLink.hubs.pairAnother') }));
    const dialog = within(await screen.findByRole('dialog', { name: t('appLink.hubs.pairAnother') }));
    const address = dialog.getByLabelText(t('appLink.pair.hubUrl'), { exact: false });
    await userEvent.type(address, SECOND_APP_LINK.hub?.url ?? '');
    await userEvent.type(dialog.getByLabelText(t('appLink.pair.code'), { exact: false }), MOCK_APP_LINK_CODE);
    await userEvent.click(dialog.getByRole('button', { name: t('appLink.pair.submit') }));

    const same = t('appLink.pair.sameHub', { hub: HARBOR });
    const said = await dialog.findAllByText(same);
    expect(said).toHaveLength(1);
    expect(address.getAttribute('aria-describedby')?.split(' ')).toContain(said[0]?.id);
    const pointer = dialog.getByRole('link', { name: t('appLink.pair.sameHubSummary') });
    expect(pointer).toHaveAttribute('href', `#${address.id}`);
    expect(pointer).not.toHaveTextContent(same);
  });
});
