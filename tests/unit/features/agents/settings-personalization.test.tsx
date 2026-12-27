/**
 * Settings → Personalization (capability `agents.personalization`) against the in-process MockBackend: the saved
 * instructions show, Save writes them, a refused save says so, the four states, and no memory switch while Settings ›
 * What the AI remembers about you ships (tests/unit/features/agents/settings-memory.test.tsx).
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { feature } from '../../../../src/features/agents/feature.ts';
import { PersonalizationSection } from '../../../../src/features/agents/settings/PersonalizationSection.tsx';
import { SEED_PERSONALIZATION } from '../../../../src/mocks/agents.mock.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    agents: { personalization: true, memory: true },
  }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderSection(scenario: MockScenario = { global: null, endpoints: {} }) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  const update = vi.spyOn(handle.client, 'updatePersonalization');
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  const router = createMemoryRouter([{ path: '*', element: <PersonalizationSection /> }], {
    initialEntries: ['/chat?settings'],
  });
  render(
    <TestProviders services={services}>
      <RouterProvider router={router} />
    </TestProviders>,
  );
  return { update, router };
}

const aboutField = () => screen.findByRole('textbox', { name: t('agents.personalization.aboutYou.label') });

describe('Personalization', () => {
  it('is a settings section of the Agents tab while its switch is on', () => {
    expect(feature.settingsSections?.map((section) => section.id)).toContain('agents-personalization');
  });

  it('shows the saved instructions and saves an edit with Save', async () => {
    const user = userEvent.setup();
    const { update } = renderSection();
    const about = await aboutField();
    expect(about).toHaveValue(SEED_PERSONALIZATION.aboutYou);
    expect(screen.getByRole('textbox', { name: t('agents.personalization.responseStyle.label') })).toHaveValue(
      SEED_PERSONALIZATION.responseStyle,
    );
    await user.clear(about);
    await user.type(about, 'I teach maths.');
    expect(update).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: t('agents.personalization.save') }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith({
        aboutYou: 'I teach maths.',
        responseStyle: SEED_PERSONALIZATION.responseStyle,
        reviewerRules: SEED_PERSONALIZATION.reviewerRules,
      });
    });
  });

  it('edits the rules for Auto mode’s reviewer, and will not save more than the cap', async () => {
    const user = userEvent.setup();
    const { update } = renderSection();
    await aboutField();
    const rules = screen.getByRole('textbox', { name: t('agents.personalization.reviewerRules.label') });
    expect(rules).toHaveValue(SEED_PERSONALIZATION.reviewerRules);
    await user.clear(rules);
    await user.type(rules, 'git status is always fine.');
    await user.click(screen.getByRole('button', { name: t('agents.personalization.save') }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ reviewerRules: 'git status is always fine.' }));
    });
    update.mockClear();
    await user.clear(rules);
    await user.click(rules);
    await user.paste('x'.repeat(2001));
    expect(
      await screen.findByText(t('agents.personalization.reviewerRules.tooLong', { max: 2000, count: 2001 })),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('agents.personalization.save') }));
    expect(update).not.toHaveBeenCalled();
  });

  it('says so when the save is refused', async () => {
    const user = userEvent.setup();
    renderSection({ global: null, endpoints: { updatePersonalization: { variant: 'error' } } });
    await aboutField();
    await user.click(screen.getByRole('button', { name: t('agents.personalization.save') }));
    expect(await screen.findByText(t('agents.personalization.saveFailed'))).toBeInTheDocument();
  });

  it('shows the error state with Try again when it cannot load', async () => {
    renderSection({ global: null, endpoints: { getPersonalization: { variant: 'error' } } });
    expect(await screen.findByText(t('agents.personalization.errorTitle'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
  });

  it('leaves the memory switch to the memory section while that ships', async () => {
    renderSection();
    await aboutField();
    expect(screen.queryByRole('switch', { name: t('agents.personalization.memory.label') })).toBeNull();
  });
});
