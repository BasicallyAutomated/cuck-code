/**
 * The Scratch list and Promote (P.20) against the in-process mock backend: both scratch projects listed, a promote
 * takes its project off the list, a promote of a project whose session is answering is refused with its reason, and an
 * empty list says so.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient } from '../../../../api/index.ts';
import { t } from '../../../../copy/index.ts';
import type { MockScenario } from '../../../../mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../../../../tests/unit/shell/harness.tsx';
import { ScratchSection } from './ScratchSection.tsx';

afterEach(() => {
  cleanup();
});

function renderWith(scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <ScratchSection />
    </TestProviders>,
  );
}

const promoteButton = (name: string) =>
  screen.findByRole('button', { name: t('projectFolders.scratch.promote', { name }) });

async function promote(name: string, as: string) {
  const user = userEvent.setup();
  await user.click(await promoteButton(name));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText(new RegExp(t('projectFolders.scratch.dialog.name'))), as);
  await user.click(within(dialog).getByRole('button', { name: t('projectFolders.scratch.dialog.submit') }));
}

describe('the Scratch list', () => {
  it('lists the scratch projects, and says plainly when there are none', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    expect(await promoteButton('Scratch · snake game')).toBeTruthy();
    expect(await promoteButton('Scratch · web scraper')).toBeTruthy();
    cleanup();
    renderWith({ global: null, endpoints: { listScratchProjects: { variant: 'empty' } } });
    expect(await screen.findByText(t('projectFolders.scratch.empty'))).toBeTruthy();
  });

  it('promote takes the project off the list', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    await promote('Scratch · snake game', 'Snake game');
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: t('projectFolders.scratch.promote', { name: 'Scratch · snake game' }) }),
      ).toBeNull();
    });
    expect(await promoteButton('Scratch · web scraper')).toBeTruthy();
  });

  it('promote is refused while a session is answering, and the project stays', async () => {
    renderWith({ global: 'populated', endpoints: {} });
    await promote('Scratch · web scraper', 'Scraper');
    expect(await screen.findByText(t('projectFolders.scratch.refused'))).toBeTruthy();
    expect(await promoteButton('Scratch · web scraper')).toBeTruthy();
  });
});
