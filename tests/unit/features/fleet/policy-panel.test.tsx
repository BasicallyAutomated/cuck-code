/**
 * The policy panel's work (A3.15-A3.17) against the in-process mock backend: what each machine reported, the idle-only
 * state, the rules in words, and the dry-run-first flow: Apply stays off until a preview of exactly the form's content,
 * and a change after the preview turns it off again.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { PolicyPanel } from '../../../../src/features/fleet/policy/index.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

async function renderPanel() {
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <PolicyPanel />
    </TestProviders>,
  );
  await screen.findByRole('heading', { level: 3, name: 'Office PC' });
}

const card = (label: string): HTMLElement => {
  const item = screen.getByRole('heading', { level: 3, name: label }).closest('li');
  if (item === null) throw new Error(`no card for ${label}`);
  return item;
};

describe('the policy panel', () => {
  it('shows tags, the idle-only state, what each machine reported and the rules in words', async () => {
    await renderPanel();
    const office = within(card('Office PC'));
    expect(office.getByText(t('fleetPolicy.idle.present'), { exact: false })).toBeTruthy();
    expect(office.getByText(/windows · x86_64 · 12 cores/)).toBeTruthy();
    expect(within(card('vega')).getByText(/NVIDIA GeForce RTX 3080/)).toBeTruthy();
    expect(within(card('vega')).getByText('lab')).toBeTruthy();
    expect(within(card('Smallpi')).getByText(t('fleetPolicy.machine.kiosk'))).toBeTruthy();
    expect(within(card('This machine')).getByText(t('fleetPolicy.machine.asks'))).toBeTruthy();
    expect(screen.getByText(t('fleetPolicy.rules.ask', { tag: 'production' }))).toBeTruthy();
  });

  it('applies nothing until a preview of exactly the form is on screen', async () => {
    const user = userEvent.setup();
    await renderPanel();
    await user.click(
      within(card('vega')).getByRole('button', { name: t('fleetPolicy.machine.editLabel', { machine: 'vega' }) }),
    );
    const dialog = await screen.findByRole('dialog');
    const apply = within(dialog).getByRole('button', { name: t('fleetPolicy.dialog.apply') });
    expect((apply as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: t('fleetPolicy.dialog.preview') }));
    await within(dialog).findByText(t('fleetPolicy.dryRun.title'));
    expect(within(dialog).getByText(t('fleetPolicy.dryRun.notApplied'))).toBeTruthy();
    expect((apply as HTMLButtonElement).disabled).toBe(false);
    // A change after the preview: the preview no longer describes the form.
    await user.click(within(dialog).getByRole('switch', { name: t('fleetPolicy.dialog.idleOnly') }));
    await waitFor(() => {
      expect((apply as HTMLButtonElement).disabled).toBe(true);
    });
    expect(within(dialog).queryByText(t('fleetPolicy.dryRun.title'))).toBeNull();
  });

  it('applying closes the dialog and the panel reads the change back', async () => {
    const user = userEvent.setup();
    await renderPanel();
    await user.click(
      within(card('Office PC')).getByRole('button', {
        name: t('fleetPolicy.machine.editLabel', { machine: 'Office PC' }),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('switch', { name: t('fleetPolicy.dialog.idleOnly') }));
    await user.click(within(dialog).getByRole('button', { name: t('fleetPolicy.dialog.preview') }));
    await within(dialog).findByText(t('fleetPolicy.dryRun.title'));
    await user.click(within(dialog).getByRole('button', { name: t('fleetPolicy.dialog.apply') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await waitFor(() => {
      expect(within(card('Office PC')).getByText(t('fleetPolicy.idle.off'))).toBeTruthy();
    });
  });
});
