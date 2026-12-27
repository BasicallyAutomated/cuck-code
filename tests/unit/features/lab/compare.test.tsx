/**
 * The Lab's Compare view (`lab.compare` pinned on): the model list, validation on submit, and one prompt answered by
 * two models side by side — each a temporary conversation streaming its reply into its own column — with the
 * tokens and time when done, and one announcement.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { renderLab } from './compare-harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { lab: { compare: true } }),
);

const COMPARE = '/compare';

describe('Lab › Compare', () => {
  it('is a section of the Lab, under Build', async () => {
    renderLab();
    const nav = await screen.findByRole('navigation', { name: t('lab.navLabel') });
    const build = within(nav).getByRole('region', { name: t('workbench.groups.build') });
    expect(within(build).getByRole('link', { name: t('lab.views.compare') })).toHaveAttribute('href', '/lab/compare');
  });

  it('lists the models with the first two available ones chosen, and the unavailable one disabled', async () => {
    renderLab(COMPARE);
    const swift = await screen.findByRole('checkbox', { name: t('lab.compare.models.option', { model: 'Swift' }) });
    expect(swift).toBeChecked();
    expect(screen.getByRole('checkbox', { name: t('lab.compare.models.option', { model: 'Kestrel' }) })).toBeChecked();
    const albatross = screen.getByRole('checkbox', {
      name: t('lab.compare.models.unavailable', { model: 'Albatross' }),
    });
    expect(albatross).not.toBeChecked();
    expect(albatross).toBeDisabled();
  });

  it('asks for a prompt and two or three models before comparing', async () => {
    const user = userEvent.setup();
    const { handle } = renderLab(COMPARE);
    const create = vi.spyOn(handle.client, 'createConversation');
    const swift = await screen.findByRole('checkbox', { name: t('lab.compare.models.option', { model: 'Swift' }) });
    await user.click(swift);
    await user.click(screen.getByRole('button', { name: t('lab.compare.run') }));
    expect(await screen.findByRole('link', { name: t('lab.compare.prompt.required') })).toBeVisible();
    expect(screen.getByRole('link', { name: t('lab.compare.models.count') })).toBeVisible();
    expect(screen.getByRole('textbox', { name: t('lab.compare.prompt.label') })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('streams one prompt to two models side by side, in temporary conversations', async () => {
    const user = userEvent.setup();
    const { handle } = renderLab(COMPARE);
    const create = vi.spyOn(handle.client, 'createConversation');
    const send = vi.spyOn(handle.client, 'sendMessage');
    await user.type(
      await screen.findByRole('textbox', { name: t('lab.compare.prompt.label') }),
      'How do workers help?',
    );
    await user.click(screen.getByRole('button', { name: t('lab.compare.run') }));

    const grid = await screen.findByRole('group', { name: t('lab.compare.resultsLabel') });
    const swift = within(grid).getByRole('region', { name: 'Swift' });
    const kestrel = within(grid).getByRole('region', { name: 'Kestrel' });
    await waitFor(() => {
      expect(within(swift).getByText(t('lab.compare.status.done'))).toBeVisible();
      expect(within(kestrel).getByText(t('lab.compare.status.done'))).toBeVisible();
    });
    // The reasoning model's reply (its own script) and the default model's: different words in each column.
    await waitFor(() => {
      expect(kestrel.textContent).toContain('Short version');
      expect(swift.textContent).toContain('keeps long conversations fast');
    });
    expect(within(swift).getByText(/tokens/)).toBeVisible();
    expect(within(swift).getByText(t('lab.compare.took', { duration: '' }).trim(), { exact: false })).toBeVisible();

    expect(create).toHaveBeenCalledTimes(2);
    for (const [body] of create.mock.calls) expect(body).toMatchObject({ kind: 'assistant', temporary: true });
    expect(send.mock.calls.map(([, body]) => body.modelId).sort()).toEqual(['kestrel-2', 'swift-1']);
    // Nothing of the comparison lands in the history.
    const listed = await handle.client.listConversations({ limit: 100 });
    const created: readonly Conversation[] = await Promise.all(
      create.mock.results.map((result) => result.value as Promise<Conversation>),
    );
    for (const conversation of created) expect(listed.data.some((row) => row.id === conversation.id)).toBe(false);

    // A new comparison clears the columns.
    await user.click(screen.getByRole('button', { name: t('lab.compare.reset') }));
    expect(screen.queryByRole('group', { name: t('lab.compare.resultsLabel') })).toBeNull();
  });

  it('shows the model list’s error with a retry', async () => {
    renderLab(COMPARE, { global: 'populated', endpoints: { listModels: { variant: 'error' } } });
    expect(await screen.findByText(t('lab.compare.models.errorTitle'))).toBeVisible();
  });
});
