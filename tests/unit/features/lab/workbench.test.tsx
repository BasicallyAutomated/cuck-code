/**
 * The Lab as the workbench host, with the lab feature's own modules (every lab switch on, `workbench.access` off: the
 * gate has its own test): grouped section navigation with the current one marked, a section per URL segment, old
 * `?view=` names and moved modules redirected, an unknown section sent to `/lab`, the phone list → detail, and
 * nothing placed. (Other features' modules in the Lab: their own tests; the placement logic: tests/unit/workbench.)
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { LAB_MODULES } from '../../../../src/features/lab/modules.ts';
import { here, renderHosts } from '../../workbench/harness.tsx';
import { placeAll } from '../../workbench/support.ts';
import { LAB, labPage } from './lab-host.tsx';

// The Lab's evals, experiments and traces are placed off in config/workbench.ts (cc/shake 5341ec8e: their engine
// side was stripped); these tests exercise them, so they pin them on (AGENTS.md rule 7: a test pins its switches).
vi.mock('../../../../config/workbench.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../config/workbench.ts')>();
  return { ...actual, WORKBENCH: { ...actual.WORKBENCH, evals: 'lab', experiments: 'lab', traces: 'lab' } };
});

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    lab: { compare: true },
  }),
);

const CONTRIBUTIONS = [{ owner: 'lab' as const, modules: LAB_MODULES }];
const labNav = () => screen.findByRole('navigation', { name: t('lab.navLabel') });

describe('the Lab', () => {
  it('groups its sections in order, opens on the first and marks it', async () => {
    renderHosts('/lab', { pages: [labPage(LAB)] });
    const nav = await labNav();
    expect(
      within(nav)
        .getAllByRole('heading')
        .map((heading) => heading.textContent),
    ).toEqual([
      t('workbench.groups.build'),
      t('workbench.groups.models'),
      t('workbench.groups.evaluate'),
      t('workbench.groups.observe'),
      t('workbench.groups.developer'),
    ]);
    const evaluate = within(nav).getByRole('region', { name: t('workbench.groups.evaluate') });
    expect(
      within(evaluate)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([t('lab.views.evals'), t('lab.views.experiments')]);
    expect(within(nav).getByRole('link', { name: t('lab.views.compare') })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { level: 1, name: t('shell.routes.lab') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: t('lab.views.compare') })).toBeInTheDocument();
  });

  it('shows the section its URL names, and moves with a click', async () => {
    const user = userEvent.setup();
    const { router } = renderHosts('/lab/experiments', { pages: [labPage(LAB)] });
    expect(await screen.findByRole('region', { name: t('lab.regions.experiments') })).toBeInTheDocument();
    await user.click(within(await labNav()).getByRole('link', { name: t('lab.views.traces') }));
    await waitFor(() => {
      expect(here(router)).toBe('/lab/traces');
    });
    expect(await screen.findByRole('region', { name: t('lab.regions.traces') })).toBeInTheDocument();
  });

  it('sends the old `?view=` names to their sections, keeping the other params', async () => {
    const { router } = renderHosts('/lab?view=investigate', { pages: [labPage(LAB)] });
    await waitFor(() => {
      expect(here(router)).toBe('/lab/traces');
    });
    const other = renderHosts('/lab?view=test&suite=s-1', { pages: [labPage(LAB)] });
    await waitFor(() => {
      expect(here(other.router)).toBe('/lab/evals?suite=s-1');
    });
  });

  it('sends a module placed elsewhere to where it lives, and an unknown section to the Lab', async () => {
    const moved = placeAll(CONTRIBUTIONS, 'lab', { traces: 'tab' });
    const { router } = renderHosts('/lab/traces', { pages: [labPage(moved)] });
    await waitFor(() => {
      expect(here(router)).toBe('/traces');
    });
    const unknown = renderHosts('/lab/nope', { pages: [labPage(LAB)] });
    await waitFor(() => {
      expect(here(unknown.router)).toBe('/lab');
    });
  });

  it('on a phone, lists its sections with a line each, then shows one with a way back', async () => {
    const user = userEvent.setup();
    const { router } = renderHosts('/lab', { pages: [labPage(LAB)], layout: 'compact' });
    const nav = await labNav();
    const traces = within(nav).getByRole('link', { name: new RegExp(t('lab.views.traces')) });
    expect(traces).toHaveTextContent(t('lab.viewDescriptions.traces'));
    expect(screen.queryByRole('region', { name: t('lab.regions.traces') })).toBeNull();
    await user.click(traces);
    await waitFor(() => {
      expect(here(router)).toBe('/lab/traces');
    });
    expect(await screen.findByRole('region', { name: t('lab.regions.traces') })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: t('lab.navLabel') })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('lab.back') }));
    await waitFor(() => {
      expect(here(router)).toBe('/lab');
    });
  });

  it('says so when nothing is placed in it', async () => {
    renderHosts('/lab', { pages: [labPage(placeAll(CONTRIBUTIONS, 'off'))] });
    expect(await screen.findByText(t('lab.none.title'))).toBeVisible();
    expect(screen.queryByRole('navigation', { name: t('lab.navLabel') })).toBeNull();
  });
});
