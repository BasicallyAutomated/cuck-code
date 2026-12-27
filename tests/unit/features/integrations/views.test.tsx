/**
 * The Integrations tab's flows against the in-process MockBackend: search and category filters; installing through
 * the consent screen (what it can do, required settings checked); an integration's details with Uninstall; the
 * installed plugins with their permissions, the On switch and Uninstall (through the plugin's integration, whose id is
 * not the plugin's); the dev-mode loader refusing an invalid manifest and
 * loading a valid one.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import {
  PLUGIN_INTEGRATION_IDS,
  WORD_COUNT_MANIFEST,
  WORD_COUNT_SOURCE,
} from '../../../../src/mocks/integrations.mock.ts';
import { renderIntegrations } from './harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    integrations: { directory: true },
    plugins: { runtime: true, devMode: true },
  }),
);

const card = async (name: string): Promise<HTMLElement> => {
  const list = await screen.findByRole('list', { name: t('integrations.directory.listLabel') });
  return within(list)
    .getByRole('heading', { name: new RegExp(name, 'u') })
    .closest('li') as HTMLElement;
};

describe('integrations views', () => {
  it('filters the directory by words and category, and says how many', async () => {
    const user = userEvent.setup();
    renderIntegrations();
    await screen.findByRole('list', { name: t('integrations.directory.listLabel') });
    await user.type(screen.getByRole('searchbox', { name: t('integrations.directory.search') }), 'ticket');
    await waitFor(() => {
      expect(
        within(screen.getByRole('group', { name: t('integrations.directory.filters') })).getByRole('status'),
      ).toHaveTextContent(t('integrations.directory.count.one', { count: '1' }));
    });
    await user.clear(screen.getByRole('searchbox', { name: t('integrations.directory.search') }));
    await user.selectOptions(screen.getByRole('combobox', { name: t('integrations.directory.category') }), 'files');
    await waitFor(() => {
      expect(
        within(screen.getByRole('group', { name: t('integrations.directory.filters') })).getByRole('status'),
      ).toHaveTextContent(t('integrations.directory.count.one', { count: '1' }));
    });
  });

  it('installs through the consent screen, after its required settings', async () => {
    const user = userEvent.setup();
    renderIntegrations();
    const pipeline = await card('Pipeline CRM');
    await user.click(within(pipeline).getByRole('button', { name: t('integrations.common.install') }));
    const consent = await screen.findByRole('dialog', { name: t('ui.consentDialog.title', { name: 'Pipeline CRM' }) });
    expect(within(consent).getByText(t('platform.scopes.messagesRead.title'))).toBeVisible();
    expect(within(consent).getByText(t('integrations.consent.notes.service'))).toBeVisible();
    expect(within(consent).getByRole('button', { name: t('ui.consentDialog.cancel') })).toHaveFocus();
    await user.click(within(consent).getByRole('button', { name: t('integrations.consent.allow') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(within(await card('Pipeline CRM')).getByText(t('integrations.common.installed'))).toBeVisible();
  });

  it('opens an integration’s details and uninstalls it after asking', async () => {
    const user = userEvent.setup();
    renderIntegrations('?integration=int-ticket-desk');
    const sheet = await screen.findByRole('dialog');
    // The dialog's (visually hidden) title and the ConsentHeader both name it.
    expect((await within(sheet).findAllByRole('heading', { name: 'Ticket desk' })).length).toBeGreaterThan(0);
    expect(within(sheet).getByRole('heading', { name: t('integrations.sheet.accessGranted') })).toBeVisible();
    await user.click(within(sheet).getByRole('button', { name: t('integrations.common.uninstall') }));
    await user.click(await screen.findByRole('button', { name: t('integrations.uninstallConfirm.confirm') }));
    expect(await within(sheet).findByRole('button', { name: t('integrations.common.install') })).toBeVisible();
  });

  it('lists installed plugins with what they can do, and turns one off', async () => {
    const user = userEvent.setup();
    renderIntegrations('?view=plugins');
    const list = await screen.findByRole('list', { name: t('integrations.plugins.listLabel') });
    const wordCount = within(list)
      .getByRole('heading', { name: /Word count/u })
      .closest('li') as HTMLElement;
    expect(within(wordCount).getByText(t('platform.permissions.messagesRead.title'))).toBeVisible();
    expect(within(wordCount).getByText(t('platform.extensionPoints.messageActions'))).toBeVisible();
    const toggle = within(wordCount).getByRole('switch', { name: t('integrations.plugins.enabled') });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(() => {
      expect(toggle).not.toBeChecked();
    });
  });

  it('uninstalls a plugin through the integration that installed it (not by the plugin id)', async () => {
    const user = userEvent.setup();
    const { handle } = renderIntegrations('?view=plugins');
    const list = await screen.findByRole('list', { name: t('integrations.plugins.listLabel') });
    const wordCount = within(list)
      .getByRole('heading', { name: /Word count/u })
      .closest('li') as HTMLElement;
    await user.click(within(wordCount).getByRole('button', { name: t('integrations.common.uninstall') }));
    await user.click(await screen.findByRole('button', { name: t('integrations.uninstallConfirm.confirm') }));
    await waitFor(() => {
      expect(within(list).queryByRole('heading', { name: /Word count/u })).toBeNull();
    });
    const uninstalls = (await handle.requestLog()).filter((entry) => entry.endpoint === 'uninstallIntegration');
    expect(uninstalls).toHaveLength(1);
    expect(uninstalls[0]).toMatchObject({
      outcome: 'ok',
      params: { integrationId: PLUGIN_INTEGRATION_IDS.wordCount },
    });
    expect(PLUGIN_INTEGRATION_IDS.wordCount).not.toBe(WORD_COUNT_MANIFEST.id);
  });

  it('dev mode: an invalid manifest lists its problems; a valid one loads', async () => {
    const user = userEvent.setup();
    renderIntegrations('?view=plugins');
    const dev = await screen.findByRole('region', { name: t('integrations.plugins.dev.title') });
    const input = dev.querySelector('input[type="file"]') as HTMLInputElement;
    const bundle = new File([WORD_COUNT_SOURCE], 'bundle.js', { type: 'text/javascript' });
    const broken = new File([JSON.stringify({ ...WORD_COUNT_MANIFEST, permissions: ['camera'] })], 'manifest.json', {
      type: 'application/json',
    });
    await user.upload(input, [broken, bundle]);
    expect(await within(dev).findByText(/"camera" is not a permission/u)).toBeVisible();
    const fine = new File(
      [JSON.stringify({ ...WORD_COUNT_MANIFEST, id: 'dev.word-count', name: 'Dev count' })],
      'manifest.json',
      {
        type: 'application/json',
      },
    );
    await user.upload(input, [fine, bundle]);
    const list = await screen.findByRole('list', { name: t('integrations.plugins.listLabel') });
    expect(await within(list).findByRole('heading', { name: /Dev count/u })).toBeVisible();
    expect(within(list).getByText(t('integrations.plugins.dev.badge'))).toBeVisible();
  });
});
