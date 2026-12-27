/**
 * Accounts phase 4b, Settings › Hub connection › "Pair another AutoHUB" (src/app/app-link/AppLinkSection.tsx), over
 * the mock backend (two hubs paired in its populated dataset): the pairing form in a dialog, offered once a hub is
 * paired (none paired, the form is the section itself). A hub already paired is refused by the engine (409) and said
 * beside its address, plainly, naming the hub, not as the generic failure; another address clears it, pairs, closes
 * the dialog and is its own card. A wrong code is still the generic failure.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { AppLinkSection } from '../../../src/app/app-link/AppLinkSection.tsx';
import { t } from '../../../src/copy/index.ts';
import { MOCK_APP_LINK_CODE, SECOND_APP_LINK } from '../../../src/mocks/app-link.mock.ts';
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

const HARBOR = SECOND_APP_LINK.hub?.name ?? '';
const hubList = () => screen.findByRole('list', { name: t('appLink.hubs.title') });
/** The cards in the list of hubs (its own items, also while the dialog hides the page). */
const cards = (list: HTMLElement) =>
  within(list)
    .getAllByRole('listitem', { hidden: true })
    .filter((item) => item.parentElement === list);
const card = (name: string) => within(screen.getByRole('listitem', { name }));
const openDialog = async () => {
  await userEvent.click(screen.getByRole('button', { name: t('appLink.hubs.pairAnother') }));
  return within(await screen.findByRole('dialog', { name: t('appLink.hubs.pairAnother') }));
};

describe('Settings › Hub connection › Pair another AutoHUB', () => {
  it('a hub already paired is refused (409) and said beside its address; another gets its own card', async () => {
    const handle = api();
    const pair = vi.spyOn(handle.client, 'pairAppLink');
    show(handle);
    const list = await hubList();
    const dialog = await openDialog();
    const address = dialog.getByLabelText(t('appLink.pair.hubUrl'), { exact: false });
    await userEvent.type(address, `${SECOND_APP_LINK.hub?.url ?? ''}/`);
    await userEvent.type(dialog.getByLabelText(t('appLink.pair.code'), { exact: false }), MOCK_APP_LINK_CODE);
    await userEvent.click(dialog.getByRole('button', { name: t('appLink.pair.submit') }));

    const same = t('appLink.pair.sameHub', { hub: HARBOR });
    expect((await dialog.findAllByText(same)).length).toBeGreaterThan(0);
    // The address field says it (its error is part of its description), not only the summary.
    const description = address.getAttribute('aria-describedby') ?? '';
    const said = description
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(said).toContain(same);
    expect(pair).toHaveBeenCalledTimes(1);
    await expect(pair.mock.results[0]?.value).rejects.toMatchObject({ body: { code: 'conflict' } });
    // Said there, plainly: not the generic failure, and nothing paired.
    expect(screen.queryByText(t('appLink.pair.failed'))).toBeNull();
    expect(cards(list)).toHaveLength(2);

    // Another address: what was said about the last one goes; this one pairs, closes, and is its own card.
    await userEvent.clear(address);
    await userEvent.type(address, 'https://hub-c.example.org/api/plugins/acme');
    expect(dialog.queryByText(same)).toBeNull();
    await userEvent.click(dialog.getByRole('button', { name: t('appLink.pair.submit') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('appLink.hubs.pairAnother') })).toBeNull();
    });
    expect(await screen.findByRole('heading', { name: 'hub-c.example.org' })).toBeInTheDocument();
    expect(cards(list)).toHaveLength(3);
    expect(card('hub-c.example.org').getByText(t('appLink.state.connected'))).toBeInTheDocument();
    expect(card('hub-c.example.org').queryByText(t('appLink.hubs.primary'))).toBeNull();
  });

  it('a wrong code for a new hub is the generic failure, not "already paired"', async () => {
    show(api());
    const list = await hubList();
    const dialog = await openDialog();
    await userEvent.type(
      dialog.getByLabelText(t('appLink.pair.hubUrl'), { exact: false }),
      'https://hub-d.example.org/api/plugins/acme',
    );
    await userEvent.type(dialog.getByLabelText(t('appLink.pair.code'), { exact: false }), 'WRONG-0000');
    await userEvent.click(dialog.getByRole('button', { name: t('appLink.pair.submit') }));
    expect(await screen.findByText(t('appLink.pair.failed'))).toBeInTheDocument();
    expect(screen.queryByText(t('appLink.pair.sameHub', { hub: HARBOR }), { exact: false })).toBeNull();
    expect(cards(list)).toHaveLength(2);
  });

  it('is offered once a hub is paired; with none, the form is the section itself', async () => {
    show(api({ global: null, endpoints: { listAppLinks: { variant: 'empty' } } }));
    expect(await screen.findByText(t('appLink.state.unlinked'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('appLink.hubs.pairAnother') })).toBeNull();
    cleanup();
    show(api());
    await hubList();
    expect(screen.getByRole('button', { name: t('appLink.hubs.pairAnother') })).toHaveAttribute(
      'aria-haspopup',
      'dialog',
    );
  });
});
