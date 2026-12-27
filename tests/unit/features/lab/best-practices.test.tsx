/**
 * Lab › Models › Best practices (2026-12-13): the section lists each note with its model's name and tier, adds one for a
 * model picked from the catalogue (only models without a note are offered), edits and removes one, and restores the
 * shipped notes. Every change saves through `PUT /v1/models/best-practices` (the in-process mock).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { BestPracticesSection } from '../../../../src/features/lab/models/BestPracticesSection.tsx';
import { createModelsMocks, MOCK_BEST_PRACTICES } from '../../../../src/mocks/models.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

const MODELS = createModelsMocks().listModelCatalogue.populated.models;
const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderSection() {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <BestPracticesSection models={MODELS} />
    </TestProviders>,
  );
  return handle;
}

const button = (name: string) => screen.getByRole('button', { name });
const list = () => screen.getByRole('list', { name: t('aiAccounts.models.bestPractices.listLabel') });
const dialog = () => screen.getByRole('dialog');

describe('the best practices section', () => {
  it('lists each note with its model’s name and tier, as the shipped notes', async () => {
    renderSection();
    expect(screen.getByRole('heading', { name: t('aiAccounts.models.bestPractices.title') })).toBeInTheDocument();
    const first = MOCK_BEST_PRACTICES.notes[0];
    await screen.findByText(first?.text ?? 'missing');
    const rows = within(list()).getAllByRole('listitem');
    expect(rows).toHaveLength(MOCK_BEST_PRACTICES.notes.length);
    expect(within(rows[0] as HTMLElement).getByText('GLM 5.3 (Fireworks)')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText('Kimi K2 (Fireworks)')).toBeInTheDocument();
    expect(screen.getByText(t('aiAccounts.models.bestPractices.shipped'))).toBeInTheDocument();
    expect(screen.getByText(t('aiAccounts.models.bestPractices.count', { count: '2', max: '40' }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('aiAccounts.models.bestPractices.restore') })).toBeNull();
  });

  it('adds a note for a model without one, then edits, removes and restores', async () => {
    renderSection();
    await screen.findByText(MOCK_BEST_PRACTICES.notes[0]?.text ?? 'missing');
    fireEvent.click(button(t('aiAccounts.models.bestPractices.add')));
    const picker = within(dialog()).getByLabelText(t('aiAccounts.models.bestPractices.dialog.model'));
    const offered = within(picker)
      .getAllByRole('option')
      .map((option) => option.getAttribute('value'));
    // Models that already have a note, and decision models, are not offered.
    expect(offered).not.toContain('fireworks/glm-5p3');
    expect(offered).not.toContain('fireworks/kimi-k2');
    expect(offered).not.toContain('cloudflare/clef-flash');
    fireEvent.change(picker, { target: { value: 'anthropic/claude-opus-5-5' } });
    // An empty note is refused in the dialog, never sent.
    fireEvent.click(within(dialog()).getByRole('button', { name: t('aiAccounts.models.bestPractices.dialog.save') }));
    expect(
      (await within(dialog()).findAllByText(t('aiAccounts.models.bestPractices.dialog.textRequired'))).length,
    ).toBeGreaterThan(0);
    const field = within(dialog()).getByLabelText(t('aiAccounts.models.bestPractices.dialog.text'), { exact: false });
    fireEvent.change(field, { target: { value: '  Give it the whole plan at once.  ' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: t('aiAccounts.models.bestPractices.dialog.save') }));
    await screen.findByText('Give it the whole plan at once.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(list()).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list()).getByText('Claude Opus')).toBeInTheDocument();
    expect(screen.getByText(t('aiAccounts.models.bestPractices.custom'))).toBeInTheDocument();

    // Edit the Opus note: its Edit button is described by the row's title.
    const edits = screen.getAllByRole('button', { name: t('aiAccounts.models.bestPractices.edit') });
    const opusEdit = edits.find((edit) => edit.closest('li')?.textContent.includes('Claude Opus') === true);
    expect(document.getElementById(opusEdit?.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Claude Opus');
    fireEvent.click(opusEdit as HTMLElement);
    expect(within(dialog()).getByLabelText(t('aiAccounts.models.bestPractices.dialog.model'))).toBeDisabled();
    fireEvent.change(
      within(dialog()).getByLabelText(t('aiAccounts.models.bestPractices.dialog.text'), { exact: false }),
      { target: { value: 'One step at a time.' } },
    );
    fireEvent.click(within(dialog()).getByRole('button', { name: t('aiAccounts.models.bestPractices.dialog.save') }));
    await screen.findByText('One step at a time.');
    expect(screen.queryByText('Give it the whole plan at once.')).toBeNull();

    // Remove it.
    const again = screen
      .getAllByRole('button', { name: t('aiAccounts.models.bestPractices.edit') })
      .find((edit) => edit.closest('li')?.textContent.includes('Claude Opus') === true);
    fireEvent.click(again as HTMLElement);
    fireEvent.click(within(dialog()).getByRole('button', { name: t('aiAccounts.models.bestPractices.dialog.remove') }));
    await waitFor(() => {
      expect(screen.queryByText('One step at a time.')).toBeNull();
    });
    expect(within(list()).getAllByRole('listitem')).toHaveLength(2);

    // Restore the shipped notes (after a confirmation).
    fireEvent.click(button(t('aiAccounts.models.bestPractices.restore')));
    fireEvent.click(
      await screen.findByRole('button', { name: t('aiAccounts.models.bestPractices.restoreConfirm.confirm') }),
    );
    await screen.findByText(t('aiAccounts.models.bestPractices.shipped'));
  });
});
