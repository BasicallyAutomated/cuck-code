/**
 * Accounts phase 4b, Settings › Hub connection with several AutoHUBs (src/app/app-link/AppLinkSection.tsx), over the
 * mock backend (two hubs paired in its populated dataset: Northwind Hub, the primary, connected; Harbor Works Hub,
 * reconnecting). Each hub is its own card, named by its heading: its address, its state in words, the last contact,
 * its version and who linked it, "Primary" on the first only; each card's "Open this app inside <hub>" is changed by
 * its link id, never the single-link route; the four states; and the section is offered to this app's admins only.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MyOrganizationList } from '../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { AppLinkSection } from '../../../src/app/app-link/AppLinkSection.tsx';
import { sectionShown } from '../../../src/app/features/settings-sections.ts';
import { accountAccessOf, NO_ACCOUNT_ACCESS } from '../../../src/app/shell/account/account-access.ts';
import { formatDate } from '../../../src/app/shell/index.ts';
import { t } from '../../../src/copy/index.ts';
import { SETTINGS_SECTIONS } from '../../../src/features/settings/settings-registry.ts';
import { CONNECTED_APP_LINK, SECOND_APP_LINK } from '../../../src/mocks/app-link.mock.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { sessionOf } from '../accounts/harness.tsx';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

// The section is local mode's (`code.localMode`), where the build has people and admins: pinned on.
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: true },
  }),
);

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

const NORTHWIND = CONNECTED_APP_LINK.hub?.name ?? '';
const HARBOR = SECOND_APP_LINK.hub?.name ?? '';
const hubList = () => screen.findByRole('list', { name: t('appLink.hubs.title') });
/** The cards in the list of hubs (its own items, not the facts' lists inside them; also while a dialog hides the page). */
const cards = (list: HTMLElement) =>
  within(list)
    .getAllByRole('listitem', { hidden: true })
    .filter((item) => item.parentElement === list);
const card = (name: string) => within(screen.getByRole('listitem', { name }));
const hostedSwitch = (name: string) =>
  card(name).getByRole('switch', { name: t('appLink.hostedUi.label', { hub: name }) });
const checked = (element: HTMLElement) =>
  element.getAttribute('aria-checked') ?? String((element as HTMLInputElement).checked);
const regionState = () => screen.getByRole('region', { name: t('appLink.title') }).getAttribute('data-state');

describe('Settings › Hub connection, several AutoHUBs', () => {
  it('lists each paired hub as its own card: address, state, last contact, version, who linked it; Primary on the first only', async () => {
    show(api());
    const list = await hubList();
    expect(cards(list)).toHaveLength(2);
    expect(cards(list).map((item) => within(item).getByRole('heading').textContent)).toEqual([NORTHWIND, HARBOR]);

    const northwind = card(NORTHWIND);
    expect(northwind.getByRole('heading', { level: 4, name: NORTHWIND })).toBeInTheDocument();
    expect(northwind.getByText(CONNECTED_APP_LINK.hub?.url ?? '')).toBeInTheDocument();
    expect(northwind.getByText(t('appLink.state.connected'))).toBeInTheDocument();
    expect(
      northwind.getByText(
        t('appLink.linked.lastContact', { when: formatDate(CONNECTED_APP_LINK.lastContactAt ?? '') }),
      ),
    ).toBeInTheDocument();
    expect(northwind.getByText(t('appLink.hubs.version', { version: '0.2.0' }))).toBeInTheDocument();
    expect(northwind.getByText(t('appLink.linked.owner', { name: 'Ada Lovelace' }))).toBeInTheDocument();
    expect(northwind.getByText(t('appLink.hubs.primary'))).toBeInTheDocument();

    // The second: reconnecting after a drop (heard from before), its own facts, not the primary.
    const harbor = card(HARBOR);
    expect(harbor.getByText(SECOND_APP_LINK.hub?.url ?? '')).toBeInTheDocument();
    expect(harbor.getByText(t('appLink.state.reconnecting'))).toBeInTheDocument();
    expect(harbor.queryByText(t('appLink.state.connected'))).toBeNull();
    expect(
      harbor.getByText(t('appLink.linked.lastContact', { when: formatDate(SECOND_APP_LINK.lastContactAt ?? '') })),
    ).toBeInTheDocument();
    expect(harbor.getByText(t('appLink.hubs.version', { version: '0.1.9' }))).toBeInTheDocument();
    expect(harbor.getByText(t('appLink.linked.owner', { name: 'Grace Hopper' }))).toBeInTheDocument();
    expect(harbor.getByText(t('appLink.linked.pending.other', { count: 3 }))).toBeInTheDocument();
    expect(harbor.queryByText(t('appLink.hubs.primary'))).toBeNull();
    expect(screen.getAllByText(t('appLink.hubs.primary'))).toHaveLength(1);

    // What the hubs reach is said once, below the cards; the jobs are the primary's, and it says so.
    expect(await screen.findAllByRole('list', { name: t('appLink.projects.title') })).toHaveLength(1);
    expect(screen.getByText(t('appLink.jobs.primaryOnly', { hub: NORTHWIND }))).toBeInTheDocument();
    expect(within(list).queryByText(t('appLink.linked.secrets'))).toBeNull();
  });

  it('each hub’s "Open this app inside" is its own switch, changed by its link id', async () => {
    const handle = api();
    const byId = vi.spyOn(handle.client, 'setAppLinkHostedUiById');
    const single = vi.spyOn(handle.client, 'setAppLinkHostedUi');
    show(handle);
    await hubList();
    expect(checked(hostedSwitch(NORTHWIND))).toBe('true');
    expect(checked(hostedSwitch(HARBOR))).toBe('false');

    await userEvent.click(hostedSwitch(HARBOR));
    await waitFor(() => {
      expect(checked(hostedSwitch(HARBOR))).toBe('true');
    });
    expect(byId).toHaveBeenCalledTimes(1);
    expect(byId).toHaveBeenLastCalledWith(SECOND_APP_LINK.linkId, { enabled: true });
    expect(checked(hostedSwitch(NORTHWIND))).toBe('true');

    await userEvent.click(hostedSwitch(NORTHWIND));
    await waitFor(() => {
      expect(checked(hostedSwitch(NORTHWIND))).toBe('false');
    });
    expect(byId).toHaveBeenLastCalledWith(CONNECTED_APP_LINK.linkId, { enabled: false });
    expect(checked(hostedSwitch(HARBOR))).toBe('true');
    expect(single).not.toHaveBeenCalled();
  });

  it('the four states: loading, error, none paired (the pairing form), paired (the cards)', async () => {
    show(api({ global: null, endpoints: { listAppLinks: { variant: 'loading' } } }));
    await waitFor(() => {
      expect(regionState()).toBe('loading');
    });
    cleanup();

    show(api({ global: null, endpoints: { listAppLinks: { variant: 'error' } } }));
    expect(await screen.findByText(t('appLink.loadFailed'))).toBeInTheDocument();
    expect(regionState()).toBe('error');
    cleanup();

    show(api({ global: null, endpoints: { listAppLinks: { variant: 'empty' } } }));
    expect(await screen.findByText(t('appLink.state.unlinked'))).toBeInTheDocument();
    expect(screen.getByLabelText(t('appLink.pair.hubUrl'), { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: t('appLink.hubs.title') })).toBeNull();
    cleanup();

    show(api());
    expect(cards(await hubList())).toHaveLength(2);
    expect(regionState()).toBe('success');
    expect(screen.queryByText(t('appLink.state.unlinked'))).toBeNull();
  });

  it('is offered to this app’s admins only (the existing gating)', () => {
    const section = SETTINGS_SECTIONS.find((entry) => entry.id === 'shell-app-link');
    if (section === undefined) throw new Error('shell-app-link is not registered');
    const organizations: MyOrganizationList = {
      organizations: [{ id: 'org-personal', name: 'Robin Ashby', personal: true, roleId: 'owner' }],
      currentId: 'org-personal',
    };
    expect(sectionShown(section, accountAccessOf(sessionOf(true).user, organizations))).toBe(true);
    expect(sectionShown(section, accountAccessOf(sessionOf(false).user, organizations))).toBe(false);
    expect(sectionShown(section, NO_ACCOUNT_ACCESS)).toBe(false);
  });
});
