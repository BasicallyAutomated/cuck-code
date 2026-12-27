/**
 * The import screen's four states (A2d.1): loading, error (with a retry), a job with no projects, and the job itself —
 * a landed project with its inventory, its moved secrets and a way into it, and one still copying with its progress —
 * plus the form, which refuses to start with a missing name or source; the import report's four states and a decision
 * (A2d.7); "Import again" (A2d.8); and the form's blocks step, chosen before any AI runs (A2d.3). Against the
 * in-process mock backend (src/mocks/imports*.mock.ts).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { ImportForm } from '../../../../src/features/code/views/import/ImportForm.tsx';
import { ImportJobView } from '../../../../src/features/code/views/import/ImportJobView.tsx';
import { ReportView } from '../../../../src/features/code/views/import/ReportView.tsx';
import { SAMPLE_IMPORT_REPORT } from '../../../../src/mocks/imports-report.mock.ts';
import { SAMPLE_IMPORT_JOB, SAMPLE_LICENCE_BLOCKED_JOB } from '../../../../src/mocks/imports.mock.ts';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(() => {
  cleanup();
});

function renderWith(ui: ReactNode, scenario: MockScenario) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  render(
    <TestProviders services={services}>
      <MemoryRouter>{ui}</MemoryRouter>
    </TestProviders>,
  );
  return handle;
}

const job = (scenario: MockScenario) =>
  renderWith(
    <ImportJobView importId={SAMPLE_IMPORT_JOB.id} onOpenProject={() => undefined} onStarted={() => undefined} />,
    scenario,
  );

const report = (scenario: MockScenario) =>
  renderWith(<ReportView importId={SAMPLE_IMPORT_REPORT.importId} itemId={SAMPLE_IMPORT_REPORT.itemId} />, scenario);

describe('the import screen', () => {
  it('loading: a busy region', async () => {
    job({ global: null, endpoints: { getCodeImport: { variant: 'loading' } } });
    const region = await screen.findByRole('region', { name: t('code.imports.regionLabel') });
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('storefront')).toBeNull();
  });

  it('error: says the import could not load', async () => {
    job({ global: null, endpoints: { getCodeImport: { variant: 'error' } } });
    expect(await screen.findByText(t('code.imports.job.errorTitle'))).toBeTruthy();
    expect(screen.queryByText('storefront')).toBeNull();
  });

  it('empty: a job with no projects says so', async () => {
    job({ global: null, endpoints: { getCodeImport: { variant: 'empty' } } });
    expect(await screen.findByText(t('code.imports.job.emptyTitle'))).toBeTruthy();
  });

  it('populated: each project with its phase, progress, inventory and a way in', async () => {
    const open = vi.fn();
    renderWith(<ImportJobView importId={SAMPLE_IMPORT_JOB.id} onOpenProject={open} onStarted={() => undefined} />, {
      global: 'populated',
      endpoints: {},
    });
    const landed = await screen.findByRole('listitem', { name: 'storefront' });
    expect(within(landed).getByText(t('code.imports.job.phase.done'))).toBeTruthy();
    await userEvent.click(within(landed).getByRole('button', { name: t('code.imports.inventory.title') }));
    expect(within(landed).getByText('MIT')).toBeTruthy();
    expect(within(landed).getByText(/API_URL, SENTRY_DSN/)).toBeTruthy();
    await userEvent.click(
      within(landed).getByRole('button', { name: t('code.imports.job.openProject', { name: 'storefront' }) }),
    );
    expect(open).toHaveBeenCalledWith('project-storefront');
    // Its secrets were moved (named, never shown), and its files are in one "Imported" commit.
    expect(within(landed).getByText(t('code.imports.job.historyImported'))).toBeTruthy();
    expect(
      within(landed).getByText(
        t('code.imports.job.secrets.item', { name: 'GITHUB_TOKEN', foundAt: 'scripts/release.ts:14' }),
      ),
    ).toBeTruthy();
    const copying = screen.getByRole('listitem', { name: 'billing-api' });
    expect(within(copying).getByText(t('code.imports.job.phase.staging'))).toBeTruthy();
    expect(within(copying).getByRole('progressbar')).toBeTruthy();
    expect(within(copying).queryByRole('button', { name: t('code.imports.inventory.title') })).toBeNull();
  });

  it('the form: refuses to start without a name and a source, then starts one import for every project', async () => {
    const started = vi.fn();
    const handle = renderWith(<ImportForm onStarted={started} />, { global: 'populated', endpoints: {} });
    await userEvent.click(await screen.findByRole('button', { name: t('code.imports.form.submit') }));
    expect(screen.getByText(t('code.imports.form.nameRequired'))).toBeTruthy();
    await userEvent.type(
      screen.getByRole('textbox', { name: new RegExp(`^${t('code.imports.form.name')}`) }),
      'billing-api',
    );
    await userEvent.click(screen.getByRole('radio', { name: new RegExp(t('code.imports.form.git')) }));
    await userEvent.type(
      screen.getByRole('textbox', { name: new RegExp(`^${t('code.imports.form.url')}`) }),
      'https://git.example.com/acme/billing-api.git',
    );
    await userEvent.click(screen.getByRole('button', { name: t('code.imports.form.submit') }));
    await vi.waitFor(() => {
      expect(started).toHaveBeenCalledTimes(1);
    });
    const log = await handle.requestLog();
    expect(log.filter((entry) => entry.endpoint === 'createCodeImport')).toHaveLength(1);
    // The analysis left on (the default) asks for it: the mock, like the server, records no `not-asked`.
    const job = started.mock.calls[0]?.[0] as typeof SAMPLE_IMPORT_JOB | undefined;
    expect(job?.items[0]?.analysis?.off?.cause).not.toBe('not-asked');
  });

  it('the AI analysis: on by default; unticked, every project asks for none', async () => {
    const started = vi.fn();
    const handle = renderWith(<ImportForm onStarted={started} />, { global: 'populated', endpoints: {} });
    const box = await screen.findByRole('checkbox', { name: t('code.imports.form.analysis') });
    const ticked = () => box.getAttribute('aria-checked') ?? String((box as HTMLInputElement).checked);
    expect(ticked()).toBe('true');
    await userEvent.type(screen.getByRole('textbox', { name: new RegExp(`^${t('code.imports.form.name')}`) }), 'quiet');
    await userEvent.click(screen.getByRole('radio', { name: new RegExp(t('code.imports.form.git')) }));
    await userEvent.type(
      screen.getByRole('textbox', { name: new RegExp(`^${t('code.imports.form.url')}`) }),
      'https://git.example.com/acme/quiet.git',
    );
    await userEvent.click(box);
    expect(ticked()).toBe('false');
    await userEvent.click(screen.getByRole('button', { name: t('code.imports.form.submit') }));
    await vi.waitFor(() => {
      expect(started).toHaveBeenCalledTimes(1);
    });
    expect((await handle.requestLog()).filter((entry) => entry.endpoint === 'createCodeImport')).toHaveLength(1);
    const job = started.mock.calls[0]?.[0] as typeof SAMPLE_IMPORT_JOB | undefined;
    expect(job?.items[0]?.analysis?.off?.cause).toBe('not-asked');
  });

  it('blocks: the blocks chosen before any AI runs go with every project, and a bad domain stops the start', async () => {
    const started = vi.fn();
    renderWith(<ImportForm onStarted={started} />, { global: 'populated', endpoints: {} });
    await userEvent.type(
      await screen.findByRole('textbox', { name: new RegExp(`^${t('code.imports.form.name')}`) }),
      'vault',
    );
    await userEvent.click(screen.getByRole('radio', { name: new RegExp(t('code.imports.form.git')) }));
    await userEvent.type(
      screen.getByRole('textbox', { name: new RegExp(`^${t('code.imports.form.url')}`) }),
      'https://git.example.com/acme/vault.git',
    );
    const vendors = screen.getByRole('group', { name: t('code.imports.blocks.vendors') });
    await userEvent.click(within(vendors).getByRole('checkbox', { name: t('code.dataTrail.vendors.anthropic') }));
    await userEvent.click(screen.getByRole('checkbox', { name: t('code.imports.blocks.webSearch') }));
    const domains = screen.getByRole('textbox', { name: new RegExp(`^${t('code.imports.blocks.domains')}`) });
    await userEvent.type(domains, 'Example.org bad_domain');
    expect(screen.getByText(t('code.imports.blocks.domainsInvalid', { value: 'bad_domain' }))).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: t('code.imports.form.submit') }));
    expect(started).not.toHaveBeenCalled();
    await userEvent.clear(domains);
    await userEvent.type(domains, 'Example.org');
    await userEvent.click(screen.getByRole('button', { name: t('code.imports.form.submit') }));
    await vi.waitFor(() => {
      expect(started).toHaveBeenCalledTimes(1);
    });
    const job = started.mock.calls[0]?.[0] as typeof SAMPLE_IMPORT_JOB | undefined;
    expect(job?.items[0]?.blocks).toEqual([
      { kind: 'ai-vendor', value: 'anthropic' },
      { kind: 'web-search', value: '' },
      { kind: 'domain', value: 'example.org' },
    ]);
  });

  it('report loading: a busy region', async () => {
    report({ global: null, endpoints: { getCodeImportReport: { variant: 'loading' } } });
    const region = await screen.findByRole('region', { name: t('code.imports.report.title') });
    expect(region.getAttribute('aria-busy')).toBe('true');
  });

  it('report error: says the report could not load', async () => {
    report({ global: null, endpoints: { getCodeImportReport: { variant: 'error' } } });
    expect(await screen.findByText(t('code.imports.report.errorTitle'))).toBeTruthy();
  });

  it('report empty: nothing to review', async () => {
    report({ global: null, endpoints: { getCodeImportReport: { variant: 'empty' } } });
    expect(await screen.findByText(t('code.imports.report.emptyTitle'))).toBeTruthy();
  });

  it('report populated: a section each, decided one at a time, entries left out before accepting', async () => {
    const handle = report({ global: 'populated', endpoints: {} });
    const memories = await screen.findByRole('listitem', { name: t('code.imports.report.section.memories') });
    expect(within(memories).getByText(t('code.imports.report.decision.pending'))).toBeTruthy();
    expect(within(memories).getByText(t('code.imports.report.personal'))).toBeTruthy();
    await userEvent.click(
      within(memories).getByRole('checkbox', {
        name: t('code.imports.report.include', { title: 'preference' }),
      }),
    );
    await userEvent.click(within(memories).getByRole('button', { name: t('code.imports.report.accept') }));
    expect(await within(memories).findByText(t('code.imports.report.decision.accepted'))).toBeTruthy();
    expect(within(memories).queryByRole('button', { name: t('code.imports.report.accept') })).toBeNull();
    const decided = (await handle.requestLog()).filter((entry) => entry.endpoint === 'decideCodeImportSection');
    expect(decided).toHaveLength(1);
    const hooks = screen.getByRole('listitem', { name: t('code.imports.report.section.hooks') });
    await userEvent.click(within(hooks).getByRole('button', { name: t('code.imports.report.drop') }));
    expect(await within(hooks).findByText(t('code.imports.report.decision.dropped'))).toBeTruthy();
  });

  it('import again: an update of a landed project starts a re-import', async () => {
    const started = vi.fn();
    const handle = renderWith(
      <ImportJobView importId={SAMPLE_IMPORT_JOB.id} onOpenProject={() => undefined} onStarted={started} />,
      { global: 'populated', endpoints: {} },
    );
    const landed = await screen.findByRole('listitem', { name: 'storefront' });
    await userEvent.click(within(landed).getByRole('button', { name: t('code.imports.job.reimport.open') }));
    await userEvent.click(within(landed).getByRole('radio', { name: new RegExp(t('code.imports.form.git')) }));
    await userEvent.type(
      within(landed).getByRole('textbox', { name: new RegExp(`^${t('code.imports.form.url')}`) }),
      'https://git.example.com/acme/storefront.git',
    );
    await userEvent.click(within(landed).getByRole('button', { name: t('code.imports.job.reimport.submit') }));
    await vi.waitFor(() => {
      expect(started).toHaveBeenCalledTimes(1);
    });
    const log = await handle.requestLog();
    expect(log.filter((entry) => entry.endpoint === 'reimportCodeProject')).toHaveLength(1);
  });

  it('import anyway: a project refused for its licences alone is offered it; it sets them for that project and lands', async () => {
    const handle = renderWith(
      <ImportJobView
        importId={SAMPLE_LICENCE_BLOCKED_JOB.id}
        onOpenProject={() => undefined}
        onStarted={() => undefined}
      />,
      { global: 'populated', endpoints: {} },
    );
    const refused = await screen.findByRole('listitem', { name: 'overlay-app' });
    expect(within(refused).getByText(t('code.imports.job.anyway.title'))).toBeTruthy();
    expect(within(refused).getByText(/Strong copyleft/)).toBeTruthy();
    await userEvent.click(within(refused).getByRole('button', { name: t('code.imports.job.anyway.submit') }));
    expect(await within(refused).findByText(t('code.imports.job.phase.done'))).toBeTruthy();
    expect(within(refused).queryByRole('button', { name: t('code.imports.job.anyway.submit') })).toBeNull();
    const log = await handle.requestLog();
    expect(log.filter((entry) => entry.endpoint === 'importCodeProjectAnyway')).toHaveLength(1);
  });

  it('import anyway: NEGATIVE CONTROL, a project with no licence-only refusal is not offered it', async () => {
    job({ global: 'populated', endpoints: {} });
    await screen.findByRole('listitem', { name: 'storefront' });
    expect(screen.queryByRole('button', { name: t('code.imports.job.anyway.submit') })).toBeNull();
  });
});
