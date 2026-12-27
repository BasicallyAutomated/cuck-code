/**
 * The SSH targets panel (A6.1, A6.2) against the in-process mock backend (src/mocks/ssh-targets.mock.ts): its four
 * states; the person's level and why; owner controls (on/off, the kill switch) only on a target they manage;
 * an agent session's lease shown and ended; the kill switch confirmed and counted; hidden targets counted, never named.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { SshTargetsList } from '../../../../src/features/code/views/ssh-targets/SshTargetsView.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { NAS, ROUTER } from '../../../../src/mocks/ssh-targets.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderWith(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <SshTargetsList projectId={SAMPLE_PROJECT_ID} />
    </TestProviders>,
  );
}

const region = () => screen.findByRole('region', { name: t('sshTargets.regionLabel') });
const card = async (name: string): Promise<HTMLElement> => {
  const heading = await screen.findByRole('heading', { level: 3, name });
  const item = heading.closest('li');
  if (item === null) throw new Error(`no card for ${name}`);
  return item;
};

describe('the SSH targets panel', () => {
  it('loading: a busy region, no target yet', async () => {
    renderWith({ global: null, endpoints: { listSshTargets: { variant: 'loading' } } });
    expect((await region()).getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText(ROUTER.name)).toBeNull();
  });

  it('error: says the targets could not load', async () => {
    renderWith({ global: null, endpoints: { listSshTargets: { variant: 'error' } } });
    expect(await screen.findByText(t('sshTargets.errorTitle'))).toBeTruthy();
  });

  it('empty: says there are none, and still offers to add one', async () => {
    renderWith({ global: null, endpoints: { listSshTargets: { variant: 'empty' } } });
    expect(await screen.findByText(t('sshTargets.empty.title'))).toBeTruthy();
    expect(screen.getByRole('button', { name: t('sshTargets.add.button') })).toBeTruthy();
  });

  it('populated: levels and why, the pinned key, owner controls only where managed, hidden counted', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const router = await card(ROUTER.name);
    const nas = await card(NAS.name);
    expect(within(router).getByText(new RegExp(t('sshTargets.reason.owner')))).toBeTruthy();
    expect(within(nas).getByText(new RegExp(t('sshTargets.reason.granted')))).toBeTruthy();
    expect(
      within(router).getByText(t('sshTargets.details.hostKey', { fingerprint: ROUTER.hostKey.fingerprint })),
    ).toBeTruthy();
    expect(within(router).getByRole('switch')).toBeTruthy();
    expect(within(nas).queryByRole('switch')).toBeNull();
    expect(within(router).getByText(t('sshTargets.leases.session'))).toBeTruthy();
    expect(screen.getByText(t('sshTargets.hidden', { count: '1' }))).toBeTruthy();
  });

  it('the kill switch asks first, then ends the leases and says how many', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const router = await card(ROUTER.name);
    await userEvent.click(within(router).getByRole('button', { name: t('sshTargets.kill.button') }));
    await userEvent.click(await screen.findByRole('button', { name: t('sshTargets.kill.confirm') }));
    expect(await screen.findByText(t('sshTargets.kill.done', { count: '1' }))).toBeTruthy();
    await waitFor(async () => {
      expect(within(await card(ROUTER.name)).getByText(t('sshTargets.leases.none'))).toBeTruthy();
    });
  });

  it('a lease ends from its row', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    const router = await card(ROUTER.name);
    const purpose = ROUTER.leases[0]?.purpose ?? '';
    await userEvent.click(within(router).getByRole('button', { name: t('sshTargets.leases.endLabel', { purpose }) }));
    expect(await within(router).findByText(t('sshTargets.leases.none'))).toBeTruthy();
  });
});
