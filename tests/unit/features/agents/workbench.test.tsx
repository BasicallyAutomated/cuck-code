/**
 * The Agents page as a workbench host (every agents switch on): the modules placed on it stay its tabs, then a last
 * tab links to the ones that live elsewhere (the Lab, their own tab, Settings), grouped by where; an old `?view=`
 * link redirects to where its module lives now, with the module's params. (The Lab's side: tests/unit/features/lab.)
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { paths } from '../../../../src/app/route-paths.ts';
import type { PlacedModule } from '../../../../src/app/workbench/placement.ts';
import { t } from '../../../../src/copy/index.ts';
import { AgentsPage } from '../../../../src/features/agents/AgentsPage.tsx';
import { AGENT_MODULES } from '../../../../src/features/agents/modules.ts';
import { here, renderHosts, type HostPage } from '../../workbench/harness.tsx';
import { placeAll } from '../../workbench/support.ts';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    agents: {
      runs: true,
      assistants: true,
      spaces: true,
      knowledge: true,
      prompts: true,
      memory: true,
      connectors: true,
      tools: true,
    },
  }),
);

const CONTRIBUTIONS = [{ owner: 'agents' as const, modules: AGENT_MODULES }];
/** The shipped defaults: runs and spaces on the Agents page, the rest in the Lab. */
const DEFAULTS = placeAll(CONTRIBUTIONS, 'lab', { runs: 'owner', spaces: 'owner' });

const agentsPage = (workbench: readonly PlacedModule[]): HostPage => ({
  path: paths.route('agents'),
  element: <AgentsPage workbench={workbench} />,
});

describe('the Agents page', () => {
  it('keeps runs and spaces, and links to the modules that live elsewhere', async () => {
    const user = userEvent.setup();
    const moved = placeAll(CONTRIBUTIONS, 'lab', {
      runs: 'owner',
      spaces: 'owner',
      memory: 'settings',
      prompts: 'tab',
    });
    renderHosts('/agents', { pages: [agentsPage(moved)] });
    const tabs = await screen.findByRole('tablist', { name: t('agents.viewsLabel') });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((tab) => tab.textContent),
    ).toEqual([t('agents.views.runs'), t('agents.views.spaces'), t('workbench.elsewhere.title')]);
    await user.click(within(tabs).getByRole('tab', { name: t('workbench.elsewhere.title') }));
    const links = await screen.findByRole('navigation', { name: t('workbench.elsewhere.label') });
    expect(
      within(links)
        .getAllByRole('heading')
        .map((heading) => heading.textContent),
    ).toEqual([t('workbench.elsewhere.inLab'), t('workbench.elsewhere.inTab'), t('workbench.elsewhere.inSettings')]);
    expect(within(links).getByRole('link', { name: new RegExp(t('agents.views.assistants')) })).toHaveAttribute(
      'href',
      '/lab/assistants',
    );
    expect(within(links).getByRole('link', { name: new RegExp(t('agents.views.prompts')) })).toHaveAttribute(
      'href',
      '/prompts',
    );
    expect(within(links).getByRole('link', { name: new RegExp(t('agents.views.memory')) })).toHaveAttribute(
      'href',
      `${paths.home()}?settings=workbench-memory`,
    );
  });

  it('with every module elsewhere, the links are the page', async () => {
    renderHosts('/agents', { pages: [agentsPage(placeAll(CONTRIBUTIONS, 'lab'))] });
    expect(await screen.findByRole('navigation', { name: t('workbench.elsewhere.label') })).toBeInTheDocument();
    expect(screen.queryByRole('tablist', { name: t('agents.viewsLabel') })).toBeNull();
  });

  it('sends an old view to where the module lives now, with its params', async () => {
    const { router } = renderHosts('/agents?view=prompts&new', { pages: [agentsPage(DEFAULTS)] });
    await waitFor(() => {
      expect(here(router)).toBe('/lab/prompts?new');
    });
    const sheet = renderHosts('/agents?view=connectors&connector=c-1', { pages: [agentsPage(DEFAULTS)] });
    await waitFor(() => {
      expect(here(sheet.router)).toBe('/lab/connectors?connector=c-1');
    });
  });
});
