/**
 * P.5, the app's own picker (Settings › Hub connection › Launch Site jobs), over the mock backend: each project the
 * hub can reach shows its job (a hidden one is not listed); the picker lists the hub's jobs, searched, and picking
 * one links the project (the row then names the job); unlinking asks first, then the row says it is not linked.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { AppLinkSection } from '../../../src/app/app-link/AppLinkSection.tsx';
import { t } from '../../../src/copy/index.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function api(scenario: MockScenario = { global: 'populated', endpoints: {} }) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(handle);
  return handle;
}

function show(handle: ApiClientHandle) {
  render(
    <TestProviders services={createTestServices({ api: handle.client, apiHandle: handle })}>
      <AppLinkSection />
    </TestProviders>,
  );
}

const jobsList = () => screen.findByRole('list', { name: t('appLink.jobs.listTitle') });
const rowOf = (list: HTMLElement, name: string): HTMLElement => {
  const title = within(list).getByText(name);
  const row = title.closest('li');
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
};

describe('Settings › Hub connection › Launch Site jobs (P.5 picker)', () => {
  it('lists the reachable projects with their job; a hidden project is not listed', async () => {
    show(api());
    const list = await jobsList();
    await waitFor(() => {
      expect(
        within(rowOf(list, 'Tiny math')).getByText(
          `${t('appLink.jobs.linkedTo', { code: 'SW-0007', title: 'Customer portal rebuild' })} · ${t('appLink.jobs.business', { business: 'Northwind Builders' })}`,
        ),
      ).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(within(rowOf(list, 'Site survey')).getByText(t('appLink.jobs.none'))).toBeInTheDocument();
    });
    expect(within(list).queryByText('Personal notes')).toBeNull();
  });

  it('picks a job, searched at the hub, and links the project to it', async () => {
    const handle = api();
    const listJobs = vi.spyOn(handle.client, 'listAppLinkJobs');
    const link = vi.spyOn(handle.client, 'linkAppLinkProjectJob');
    show(handle);
    const list = await jobsList();
    const survey = rowOf(list, 'Site survey');
    await userEvent.click(await within(survey).findByRole('button', { name: t('appLink.jobs.pick') }));
    const dialog = await screen.findByRole('dialog', {
      name: t('appLink.jobs.pickerTitle', { project: 'Site survey' }),
    });
    const jobs = await within(dialog).findByRole('list', { name: t('appLink.jobs.title') });
    for (const title of ['SW-0007 Customer portal rebuild', 'SW-0009 Field app', 'OPS-0003 Survey tooling'])
      expect(within(jobs).getByText(title)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(t('appLink.jobs.search'), { exact: false }), 'harbor');
    await waitFor(() => {
      expect(listJobs).toHaveBeenLastCalledWith({ search: 'harbor' }, expect.anything());
    });
    await waitFor(() => {
      expect(within(dialog).queryByText('SW-0007 Customer portal rebuild')).toBeNull();
    });
    const only = within(dialog).getByText('OPS-0003 Survey tooling').closest('li');
    if (only === null) throw new Error('no row for the job');
    await userEvent.click(within(only).getByRole('button', { name: t('appLink.jobs.choose') }));
    await waitFor(() => {
      expect(link).toHaveBeenCalledWith('proj-site-survey', { launchSiteJobId: 'job-ops-3', businessId: 'biz-harbor' });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(
      await within(rowOf(list, 'Site survey')).findByText(
        `${t('appLink.jobs.linkedTo', { code: 'OPS-0003', title: 'Survey tooling' })} · ${t('appLink.jobs.business', { business: 'Harbor Works' })}`,
      ),
    ).toBeInTheDocument();
  });

  it('unlinking asks first, then the project is not linked', async () => {
    const handle = api();
    const unlink = vi.spyOn(handle.client, 'unlinkAppLinkProjectJob');
    show(handle);
    const list = await jobsList();
    const tiny = rowOf(list, 'Tiny math');
    await userEvent.click(await within(tiny).findByRole('button', { name: t('appLink.jobs.unlink') }));
    const ask = await screen.findByRole('alertdialog');
    await userEvent.click(within(ask).getByRole('button', { name: t('appLink.jobs.unlinkConfirm.cancel') }));
    expect(unlink).not.toHaveBeenCalled();
    await userEvent.click(within(tiny).getByRole('button', { name: t('appLink.jobs.unlink') }));
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: t('appLink.jobs.unlinkConfirm.confirm'),
      }),
    );
    expect(await within(rowOf(list, 'Tiny math')).findByText(t('appLink.jobs.none'))).toBeInTheDocument();
    expect(unlink).toHaveBeenCalledWith('proj-tiny-math');
  });
});
