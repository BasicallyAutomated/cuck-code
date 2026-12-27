/**
 * Settings › Credentials: a credential's description can be changed after it is made (2026-11-30). The row's Edit opens one dialog with the description and the rules; saving sends
 * the new description with the rules, and the list shows it.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { Component as CredentialsSection } from '../../../../src/features/code/views/credentials/SettingsSection.tsx';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

describe('editing a credential', () => {
  it('changes its description from the Edit dialog', async () => {
    const apiHandle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(apiHandle);
    render(
      <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
        <CredentialsSection />
      </TestProviders>,
    );
    const user = userEvent.setup();
    const card = await screen.findByLabelText(t('credentials.dataName', { name: 'GITHUB_TOKEN' }));
    expect(within(card).getByText('Pushes to the release repository.')).toBeTruthy();

    await user.click(within(card).getByRole('button', { name: t('credentials.settings.rules') }));
    const dialog = await screen.findByRole('dialog', {
      name: t('credentials.dialog.rulesTitle', { name: 'GITHUB_TOKEN' }),
    });
    const field = within(dialog).getByLabelText(t('credentials.dialog.description'));
    expect((field as HTMLTextAreaElement).value).toBe('Pushes to the release repository.');
    await user.clear(field);
    await user.type(field, 'Cloudflare DNS for hub.example');
    await user.click(within(dialog).getByRole('button', { name: t('credentials.dialog.rulesSave') }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const after = await screen.findByLabelText(t('credentials.dataName', { name: 'GITHUB_TOKEN' }));
    await within(after).findByText('Cloudflare DNS for hub.example');
  });
});
