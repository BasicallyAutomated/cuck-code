/**
 * Import from other harness (2026-12-01), against the in-process mock backend:
 *  - Import shows ONE such entry where was, and it opens the dialog listing Claude
 *    Code, Codex and OpenCode;
 *  - Claude Code goes to its transfer, unchanged (/code?import=claude), and starts no import;
 *  - Codex and OpenCode each start one import of the picked project as a `harness` source of that app;
 *  - an app the server cannot read is listed with why and cannot be picked, Claude Code still offered;
 *  - it is the one way in: the multi-project form no longer offers another coding app (only "Import again" of a
 *    project that came from one does).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeImportJob } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient } from '../../../../src/api/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { CODE_IMPORT_CLAUDE, CODE_IMPORT_NEW } from '../../../../src/features/code/params.ts';
import { HarnessImportDialog } from '../../../../src/features/code/views/import/HarnessImportDialog.tsx';
import { emptyDraft } from '../../../../src/features/code/views/import/drafts.ts';
import { ImportPage } from '../../../../src/features/code/views/import/ImportPage.tsx';
import { SourcePicker } from '../../../../src/features/code/views/import/SourcePicker.tsx';
import type { MockScenario } from '../../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(() => {
  cleanup();
});

const POPULATED: MockScenario = { global: 'populated', endpoints: {} };

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

function renderWith(ui: ReactNode, scenario: MockScenario = POPULATED) {
  const handle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  const services = createTestServices({ api: handle.client, apiHandle: handle });
  render(
    <TestProviders services={services}>
      <MemoryRouter initialEntries={['/code?import=new']}>
        {ui}
        <Where />
      </MemoryRouter>
    </TestProviders>,
  );
  return handle;
}

const dialog = () => screen.findByRole('dialog', { name: t('code.imports.harnessImport.title') });
const radio = (scope: HTMLElement, name: string) => within(scope).findByRole('radio', { name: new RegExp(`^${name}`) });
const imports = async (handle: ReturnType<typeof renderWith>) =>
  (await handle.requestLog()).filter((entry) => entry.endpoint === 'createCodeImport');

describe('Import from other harness', () => {
  it('Import has one entry for it, not a Claude-only button, and it lists the three harnesses', async () => {
    renderWith(<ImportPage importId={CODE_IMPORT_NEW} />);
    const open = await screen.findAllByRole('button', { name: t('code.imports.harnessImport.open') });
    expect(open).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Transfer a Claude Code project/ })).toBeNull();
    await userEvent.click(open[0] as HTMLElement);
    const box = await dialog();
    for (const name of ['Claude Code', 'Codex', 'OpenCode']) expect(await radio(box, name)).toBeTruthy();
    expect(within(box).getAllByRole('radio')).toHaveLength(3);
  });

  it('Claude Code: its transfer, unchanged, and no import started', async () => {
    const handle = renderWith(<ImportPage importId={CODE_IMPORT_NEW} />);
    await userEvent.click(await screen.findByRole('button', { name: t('code.imports.harnessImport.open') }));
    const box = await dialog();
    await userEvent.click(await radio(box, 'Claude Code'));
    await userEvent.click(within(box).getByRole('button', { name: t('code.imports.harnessImport.claudeContinue') }));
    await vi.waitFor(() => {
      expect(screen.getByTestId('where').textContent).toBe(`/code?import=${CODE_IMPORT_CLAUDE}`);
    });
    expect(await imports(handle)).toHaveLength(0);
  });

  it.each([
    { harness: 'codex', name: 'Codex', project: '/home/me/projects/shop', projectName: 'shop' },
    { harness: 'opencode', name: 'OpenCode', project: 'prj_7f3a9c2e1b', projectName: 'tiny-math' },
  ])('$name: one import of the picked project, from $name', async ({ harness, name, project, projectName }) => {
    const started = vi.fn<(job: CodeImportJob) => void>();
    const claude = vi.fn();
    const handle = renderWith(
      <HarnessImportDialog open onOpenChange={() => undefined} onClaude={claude} onStarted={started} />,
    );
    const box = await dialog();
    await userEvent.click(await radio(box, name));
    const picker = within(box).getByRole('combobox', { name: t('code.imports.form.harnessProject') });
    expect((picker as HTMLSelectElement).value).toBe(project);
    expect(within(box).getByRole('textbox', { name: new RegExp(`^${t('code.imports.form.name')}`) })).toHaveProperty(
      'value',
      projectName,
    );
    await userEvent.click(within(box).getByRole('button', { name: t('code.imports.harnessImport.submit', { name }) }));
    await vi.waitFor(() => {
      expect(started).toHaveBeenCalledTimes(1);
    });
    expect(started.mock.calls[0]?.[0].items).toEqual([
      expect.objectContaining({ name: projectName, sourceKind: 'harness', sourceLabel: `${harness}: ${project}` }),
    ]);
    expect(await imports(handle)).toHaveLength(1);
    expect(claude).not.toHaveBeenCalled();
  });

  it('an app the server cannot read is listed with why and cannot be picked; Claude Code is still offered', async () => {
    renderWith(
      <HarnessImportDialog
        open
        onOpenChange={() => undefined}
        onClaude={() => undefined}
        onStarted={() => undefined}
      />,
      { global: 'populated', endpoints: { listHarnessImportSources: { variant: 'empty' } } },
    );
    const box = await dialog();
    expect((await radio(box, 'OpenCode')).hasAttribute('disabled')).toBe(true);
    expect(within(box).getByText('OpenCode keeps no projects on this machine.')).toBeTruthy();
    expect((await radio(box, 'Claude Code')).hasAttribute('disabled')).toBe(false);
    expect(within(box).getByRole('button', { name: t('code.imports.harnessImport.claudeContinue') })).toBeTruthy();
  });
});

describe('one way in (2026-12-01)', () => {
  it('the multi-project form no longer offers another coding app; Import from other harness does', async () => {
    renderWith(<ImportPage importId={CODE_IMPORT_NEW} />);
    expect(await screen.findByRole('radio', { name: new RegExp(`^${t('code.imports.form.zip')}`) })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: new RegExp(t('code.imports.form.harness')) })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: t('code.imports.harnessImport.open') }));
    const box = await dialog();
    for (const name of ['Codex', 'OpenCode']) expect(await radio(box, name)).toBeTruthy();
  });

  it('"Import again" offers it only for a project that came from another coding app', () => {
    const offered = (offerHarness: boolean) => {
      renderWith(
        <SourcePicker draft={emptyDraft(1)} id="source" offerHarness={offerHarness} onChange={() => undefined} />,
      );
      const found = screen.queryByRole('radio', { name: new RegExp(t('code.imports.form.harness')) });
      cleanup();
      return found !== null;
    };
    expect(offered(false)).toBe(false);
    expect(offered(true)).toBe(true);
  });
});
