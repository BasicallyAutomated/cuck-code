/**
 * The Code tab's Extensions panel (A5.1, A5.2, A5.6) against the in-process MockBackend: each section's four states
 * (loading, error, empty, populated); a skill at each level; an imported hook offered only Review (no switch) until a
 * review that shows its command turns it on; a written tool kept only with a note, as a new version.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { HooksSection } from '../../../../src/features/code/views/extensions/HooksSection.tsx';
import { LibrarySection } from '../../../../src/features/code/views/extensions/LibrarySection.tsx';
import { SkillsSection } from '../../../../src/features/code/views/extensions/SkillsSection.tsx';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { HOOK_IMPORTED } from '../../../../src/mocks/extensions.mock.ts';
import type { GlobalState } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

// The mock answers not_found for a project its code workspace does not hold, like the server.
const PROJECT = SAMPLE_PROJECT_ID;
const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function renderIn(state: GlobalState, node: ReactNode) {
  const apiHandle = createInProcessApiClient({
    scenario: { global: state, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  render(<TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>{node}</TestProviders>);
}

const SECTIONS = [
  { name: 'skills', node: <SkillsSection projectId={PROJECT} />, title: 'code.extensions.skills.title' },
  { name: 'hooks', node: <HooksSection projectId={PROJECT} />, title: 'code.extensions.hooks.title' },
  { name: 'library', node: <LibrarySection projectId={PROJECT} />, title: 'code.extensions.library.title' },
] as const;

const keys = {
  skills: { error: 'code.extensions.skills.errorTitle', empty: 'code.extensions.skills.empty' },
  hooks: { error: 'code.extensions.hooks.errorTitle', empty: 'code.extensions.hooks.empty' },
  library: { error: 'code.extensions.library.errorTitle', empty: 'code.extensions.library.empty' },
} as const;

/** The StateView region of a section (its SettingsSection shares the name; the region is the one with aria-busy). */
async function stateRegion(name: string): Promise<HTMLElement> {
  const regions = await screen.findAllByRole('region', { name });
  const view = regions.find((element) => element.hasAttribute('aria-busy'));
  if (view === undefined) throw new Error('no state region');
  return view;
}

describe('Extensions panel', () => {
  for (const section of SECTIONS) {
    it(`${section.name}: loading is a busy named region`, async () => {
      renderIn('loading', section.node);
      expect(await stateRegion(t(section.title))).toHaveAttribute('aria-busy', 'true');
    });
    it(`${section.name}: error shows its title and a retry`, async () => {
      renderIn('error', section.node);
      const alert = await within(await stateRegion(t(section.title))).findByRole('alert');
      expect(alert).toHaveTextContent(t(keys[section.name].error));
      expect(within(alert).getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
    });
    it(`${section.name}: empty shows its empty state`, async () => {
      renderIn('empty', section.node);
      const view = await stateRegion(t(section.title));
      await waitFor(() => {
        expect(view).toHaveAttribute('aria-busy', 'false');
      });
      expect(within(view).getByText(t(keys[section.name].empty))).toBeInTheDocument();
    });
  }

  it('skills populated: one at each level, a person-only one marked', async () => {
    renderIn('populated', <SkillsSection projectId={PROJECT} />);
    expect(await screen.findByText('/release-notes')).toBeInTheDocument();
    expect(screen.getByText('/security-review')).toBeInTheDocument();
    expect(screen.getByText('/tidy')).toBeInTheDocument();
    for (const level of ['project', 'org', 'personal'] as const)
      expect(screen.getByText(t(`code.extensions.skills.level.${level}`))).toBeInTheDocument();
    expect(screen.getByText(t('code.extensions.skills.personOnly'))).toBeInTheDocument();
  });

  it('hooks populated: an imported hook has no switch until a review that shows its command turns it on', async () => {
    renderIn('populated', <HooksSection projectId={PROJECT} />);
    await screen.findByText(HOOK_IMPORTED.command);
    expect(screen.getByText(t('code.extensions.hooks.unreviewed'))).toBeInTheDocument();
    expect(screen.getAllByRole('switch', { name: t('code.extensions.hooks.toggle') })).toHaveLength(1);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('code.extensions.hooks.review') }));
    const dialog = await screen.findByRole('dialog', { name: t('code.extensions.hooks.reviewDialog.title') });
    expect(within(dialog).getAllByText(HOOK_IMPORTED.command).length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole('button', { name: t('code.extensions.hooks.reviewDialog.submit') }));
    await waitFor(() => {
      expect(screen.getAllByRole('switch', { name: t('code.extensions.hooks.toggle') })).toHaveLength(2);
    });
    expect(screen.queryByText(t('code.extensions.hooks.unreviewed'))).toBeNull();
  });

  it('library populated: a candidate is kept only with a note, as a version of its own', async () => {
    renderIn('populated', <LibrarySection projectId={PROJECT} />);
    expect(await screen.findByText('parse_junit')).toBeInTheDocument();
    expect(screen.getAllByText('csv_summary')).toHaveLength(2);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('code.extensions.library.promote') }));
    const dialog = await screen.findByRole('dialog', {
      name: t('code.extensions.library.dialog.title', { name: 'parse_junit' }),
    });
    const submit = within(dialog).getByRole('button', { name: t('code.extensions.library.dialog.submit') });
    await user.click(submit);
    expect(
      (await within(dialog).findAllByText(t('code.extensions.library.dialog.noteRequired'))).length,
    ).toBeGreaterThan(0);
    const note = within(dialog).getByRole('textbox', { name: new RegExp(t('code.extensions.library.dialog.note')) });
    await user.type(note, 'Read it and ran it on a report.');
    await user.click(submit);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // Kept: no longer waiting for review, listed as a kept version.
    await waitFor(() => {
      expect(screen.queryByText(t('code.extensions.library.candidates'))).toBeNull();
    });
    expect(screen.getByText('parse_junit')).toBeInTheDocument();
    expect(screen.getAllByText(t('code.extensions.library.version', { version: '1' })).length).toBeGreaterThan(0);
  });
});
